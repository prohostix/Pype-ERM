import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { hashPassword, generateUserId } from '../utils/authUtils.js';
import { sendEmail } from '../utils/emailService.js';
import { enqueueNotification } from '../utils/notificationQueue.js';
import { can } from '../access/resolve.js';
import type { PageRequest } from '../access/pageGuard.js';
import { withoutPortalLogins } from '../access/partnerSecrets.js';
import { getOrgPortalUrl } from '../utils/portalUrl.js';
import { sanitizeCustomFieldDefinitions, readCustomFieldDefinitions } from '../utils/customFields.js';

// Universities
export const getUniversities = asyncHandler(async (req: AuthRequest, res: Response) => {
  let universities: any[] = [];
  if (req.user.role === 'center_admin') {
    if (!req.user.studyCenterId) {
      console.log('Center admin without studyCenterId');
      universities = [];
    } else {
      const allocations = await prisma.programAllocation.findMany({
        where: { centerId: req.user.studyCenterId, organizationId: req.user.organizationId, isActive: true },
        include: { program: { include: { university: true } } }
      });
      const allocatedUniversityIds = Array.from(new Set(allocations.map(a => a.program?.universityId).filter(Boolean)));
      console.log('Center admin allocations:', allocations.length, 'Uni IDs:', allocatedUniversityIds);
      universities = await prisma.university.findMany({
        where: { organizationId: req.user.organizationId, id: { in: allocatedUniversityIds } },
        include: { allowedBranches: true }
      });
    }
  } else {
    console.log('Non-center admin requesting universities, role:', req.user.role);
    const isAcademicPartnerOnly = req.query.isAcademicPartnerOnly === 'true';
    const fetchAll = req.query.all === 'true';
    
    const whereClause: any = { organizationId: req.user.organizationId };
    if (!fetchAll) {
      whereClause.isAcademicPartnerOnly = isAcademicPartnerOnly;
    }
    
    universities = await prisma.university.findMany({
      where: whereClause,
      include: { allowedBranches: true }
    });
  }
  const mapped = await Promise.all(universities.map(async (u) => {
    let allocatedPartners: { id: string; name: string }[] = [];
    if (u.isAcademicPartnerOnly) {
      // Find StudyCenters that have programs from this university allocated to them
      const allocations = await prisma.programAllocation.findMany({
        where: {
          organizationId: req.user.organizationId,
          program: { universityId: u.id },
          isActive: true
        },
        include: { center: { select: { id: true, name: true, code: true } } }
      });
      
      const uniqueCenters = new Map();
      const centerPrograms = new Map<string, string[]>();
      allocations.forEach(a => {
        if (a.center) {
          uniqueCenters.set(a.center.id, a.center);
          const pList = centerPrograms.get(a.center.id) || [];
          pList.push(a.programId);
          centerPrograms.set(a.center.id, pList);
        }
      });
      allocatedPartners = Array.from(uniqueCenters.values()).map((c: any) => ({
        ...c,
        programIds: centerPrograms.get(c.id) || []
      }));
    }
    return {
      ...u,
      allowedBranchIds: u.allowedBranches || [],
      allocatedPartners
    };
  }));
  res.json({ success: true, count: mapped.length, data: mapped });
});
export const getUniversity = asyncHandler(async (req: AuthRequest, res: Response) => {
  const university = await prisma.university.findFirst({
    where: { id: req.params.id, ...(req.user.role !== 'superadmin' && { organizationId: req.user.organizationId }) },
    include: { allowedBranches: true }
  });
  if (university) {
    (university as any).allowedBranchIds = university.allowedBranches || [];
  }
  res.json({ success: true, data: university });
});
// ── Countries (scoped to the organization) ─────────────────────────────────
const cleanCountryName = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim().replace(/\s+/g, ' ');
  return t ? t.slice(0, 100) : null;
};

/**
 * Resolve a country name to the organization's own spelling, adding it to the organization's
 * list when it is new. "uk" and "UK" are the same country, so the first spelling wins.
 */
const resolveCountry = async (organizationId: string, raw: unknown): Promise<string | null> => {
  const name = cleanCountryName(raw);
  if (!name) return null;
  const existing = await prisma.country.findFirst({
    where: { organizationId, name: { equals: name, mode: 'insensitive' } },
  });
  if (existing) return existing.name;
  try {
    return (await prisma.country.create({ data: { organizationId, name } })).name;
  } catch (e: any) {
    // Lost a race with another request creating the same country: use theirs.
    if (e?.code === 'P2002') {
      const again = await prisma.country.findFirst({ where: { organizationId, name: { equals: name, mode: 'insensitive' } } });
      if (again) return again.name;
    }
    throw e;
  }
};

/** The organization's countries: the saved list plus any already typed into universities, once each. */
export const getCountries = asyncHandler(async (req: AuthRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const [saved, used] = await Promise.all([
    prisma.country.findMany({ where: { organizationId }, select: { id: true, name: true } }),
    prisma.university.groupBy({ by: ['country'], where: { organizationId, country: { not: null } }, _count: { _all: true } }),
  ]);
  const byKey = new Map<string, { id: string | null; name: string; universities: number }>();
  for (const c of saved) byKey.set(c.name.toLowerCase(), { id: c.id, name: c.name, universities: 0 });
  for (const u of used) {
    const name = cleanCountryName(u.country);
    if (!name) continue;
    const key = name.toLowerCase();
    const entry = byKey.get(key) || { id: null, name, universities: 0 };
    entry.universities += u._count._all;
    byKey.set(key, entry);
  }
  const data = Array.from(byKey.values()).sort((a, b) => a.name.localeCompare(b.name));
  res.json({ success: true, count: data.length, data });
});

/** Add a country to the organization's list. Adding one that already exists just returns it. */
export const createCountry = asyncHandler(async (req: AuthRequest, res: Response) => {
  const name = cleanCountryName(req.body?.name);
  if (!name) {
    res.status(400).json({ success: false, message: 'Country name is required' });
    return;
  }
  const organizationId = req.user.organizationId;
  const before = await prisma.country.findFirst({ where: { organizationId, name: { equals: name, mode: 'insensitive' } } });
  const canonical = await resolveCountry(organizationId, name);
  res.status(before ? 200 : 201).json({ success: true, data: { name: canonical, existed: !!before } });
});


/**
 * Validates the custom fields inside an enrollment form config before a university is saved.
 * A config sent without `customFields` keeps the ones already stored. Returns an error message, or null.
 */
const prepareFormConfig = async (
  rest: any,
  previousConfig: unknown,
  universityId?: string,
): Promise<string | null> => {
  if (rest.enrollmentFormConfig === undefined) return null;
  let config = rest.enrollmentFormConfig;
  if (typeof config === 'string') { try { config = JSON.parse(config); } catch { return 'Enrollment form settings are invalid'; } }
  if (!config || typeof config !== 'object' || Array.isArray(config)) return 'Enrollment form settings are invalid';

  const previous = readCustomFieldDefinitions(previousConfig);
  if (config.customFields === undefined) {
    rest.enrollmentFormConfig = { ...config, customFields: previous };
    return null;
  }
  const keptKeys = new Set<string>(Array.isArray(config.customFields) ? config.customFields.map((f: any) => f?.key) : []);
  const keysWithAnswers = new Set<string>();
  if (universityId) {
    for (const prev of previous) {
      if (keptKeys.has(prev.key)) continue;
      // Anyone who answered it: students of the university (set on the student or through their program),
      // and applications that are still enrollments
      const students: any[] = await prisma.$queryRaw`
        SELECT 1 FROM "Student" s
        WHERE jsonb_exists(s."customFields", ${prev.key})
          AND (s."universityId" = ${universityId}
               OR s."programId" IN (SELECT p."id" FROM "Program" p WHERE p."universityId" = ${universityId}))
        LIMIT 1`;
      const enrollments: any[] = students.length ? [] : await prisma.$queryRaw`
        SELECT 1 FROM "Enrollment" e
        WHERE jsonb_exists(e."customFields", ${prev.key})
          AND e."programId" IN (SELECT p."id" FROM "Program" p WHERE p."universityId" = ${universityId})
        LIMIT 1`;
      if (students.length || enrollments.length) keysWithAnswers.add(prev.key);
    }
  }
  const { fields, errors } = sanitizeCustomFieldDefinitions(config.customFields, previous, keysWithAnswers);
  if (errors.length) return errors[0];
  rest.enrollmentFormConfig = { ...config, customFields: fields };
  return null;
};

export const createUniversity = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { allowedBranchIds, country, ...rest } = req.body;
  const formError = await prepareFormConfig(rest, null);
  if (formError) { res.status(400).json({ success: false, message: formError }); return; }
  const university = await prisma.university.create({
    data: {
      ...rest,
      country: await resolveCountry(req.user.organizationId, country),
      organizationId: req.user.organizationId,
      allowedBranches: allowedBranchIds && allowedBranchIds.length > 0
        ? { connect: allowedBranchIds.map((id: string) => ({ id })) }
        : undefined
    }
  });
  res.status(201).json({ success: true, data: university });
});
export const updateUniversity = asyncHandler(async (req: AuthRequest, res: Response) => {
  try {
    const { allowedBranchIds, id, organizationId, createdAt, updatedAt, country, ...rest } = req.body;
    // Country is optional: left alone when not sent, cleared when sent empty, otherwise matched to the
    // organization's list (the university's own organization, not the caller's).
    // A university can only be edited from its own organization (Superadmin excepted).
    const owner = await prisma.university.findFirst({
      where: { id: req.params.id, ...(req.user.role === 'superadmin' ? {} : { organizationId: req.user.organizationId }) },
      select: { organizationId: true, enrollmentFormConfig: true },
    });
    if (!owner) { res.status(404).json({ success: false, message: 'University not found' }); return; }
    const formError = await prepareFormConfig(rest, owner.enrollmentFormConfig, req.params.id);
    if (formError) { res.status(400).json({ success: false, message: formError }); return; }
    let countryUpdate: { country: string | null } | {} = {};
    if (country !== undefined) countryUpdate = { country: await resolveCountry(owner.organizationId, country) };
    const university = await prisma.university.update({
      where: { id: req.params.id },
      data: {
        ...rest,
        ...countryUpdate,
        allowedBranches: allowedBranchIds
          ? { set: allowedBranchIds.map((bid: string) => ({ id: bid })) }
          : undefined
      }
    });
    res.json({ success: true, data: university });
  } catch (error: any) {
    console.error("Error updating university:", error);
    res.status(400).json({ success: false, message: error.message || 'Failed to update university' });
  }
});
export const deleteUniversity = asyncHandler(async (req: AuthRequest, res: Response) => {
  await prisma.university.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});
export const activateUniversity = asyncHandler(async (req: AuthRequest, res: Response) => {
  const university = await prisma.university.update({ where: { id: req.params.id }, data: { status: 'active' } });
  res.json({ success: true, data: university });
});

// Programs
/** The named university, if any, belongs to the organization */
const ownUniversity = async (universityId: unknown, organizationId: string) =>
  !universityId || Boolean(await prisma.university.findFirst({ where: { id: String(universityId), organizationId }, select: { id: true } }));

const FEE_FIELDS = ['registrationFee', 'tuitionFee', 'billingCycle', 'installments'];
/** Someone given Programs sets fees only if they may also change Fee Structures */
const dropFeesUnlessAllowed = (req: PageRequest, action: 'create' | 'edit') => {
  if (req.ownBranchOnly && !can(req.access!, 'fee_structures', action)) for (const field of FEE_FIELDS) delete req.body[field];
};

export const getPrograms = asyncHandler(async (req: AuthRequest, res: Response) => {
  let programs: any[] = [];
  const where: any = { organizationId: req.user.organizationId };
  if (req.query.universityId) {
    where.universityId = req.query.universityId as string;
  }
  if (req.user.role === 'center_admin') {
    if (!req.user.studyCenterId) {
      programs = [];
    } else {
      const allocations = await prisma.programAllocation.findMany({
        where: { centerId: req.user.studyCenterId, organizationId: req.user.organizationId, isActive: true }
      });
      const allocatedProgramIds = allocations.map(a => a.programId);
      where.id = { in: allocatedProgramIds };
      programs = await prisma.program.findMany({ 
        where, 
        include: { university: true, feeStructures: true },
        orderBy: { name: 'asc' }
      });
    }
  } else {
    programs = await prisma.program.findMany({ 
      where, 
      include: { university: true, feeStructures: true },
      orderBy: { name: 'asc' }
    });
  }
  res.json({ success: true, count: programs.length, data: programs });
});
export const getProgram = asyncHandler(async (req: AuthRequest, res: Response) => {
  const program = await prisma.program.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId }, include: { university: true } });
  if (!program) { res.status(404).json({ success: false, message: 'Program not found' }); return; }
  res.json({ success: true, data: program });
});
export const createProgram = asyncHandler(async (req: PageRequest, res: Response) => {
  dropFeesUnlessAllowed(req, 'create');
  if (!(await ownUniversity(req.body.universityId, req.user.organizationId))) {
    res.status(404).json({ success: false, message: 'University not found' });
    return;
  }
  const { registrationFee, tuitionFee, syllabus, billingCycle, installments, ...programData } = req.body;
  const program = await prisma.program.create({ 
    data: { 
      ...programData, 
      syllabus,
      organizationId: req.user.organizationId 
    } 
  });

  if (registrationFee !== undefined || tuitionFee !== undefined || installments !== undefined) {
    await prisma.feeStructure.create({
      data: {
        programId: program.id,
        organizationId: req.user.organizationId,
        feeLevel: 'program',
        registrationFee: Number(registrationFee) || 0,
        tuitionFee: Number(tuitionFee) || 0,
        billingCycle: billingCycle || 'per_year',
        installments: installments || []
      }
    });
  }

  res.status(201).json({ success: true, data: program });
});
export const updateProgram = asyncHandler(async (req: PageRequest, res: Response) => {
  const exists = await prisma.program.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!exists) { res.status(404).json({ success: false, message: 'Program not found' }); return; }
  dropFeesUnlessAllowed(req, 'edit');
  if (!(await ownUniversity(req.body.universityId, req.user.organizationId))) {
    res.status(404).json({ success: false, message: 'University not found' });
    return;
  }
  const { name, code, duration, description, status, universityId, sessionId, syllabus, courseType, hasSemesters, semesters, specialisations, subDepartmentId, registrationFee, tuitionFee, billingCycle, installments } = req.body;
  const updateData: any = {};
  if (name !== undefined) updateData.name = name;
  if (code !== undefined) updateData.code = code;
  if (duration !== undefined) updateData.duration = duration;
  if (description !== undefined) updateData.description = description;
  if (status !== undefined) updateData.status = status;
  if (universityId !== undefined) updateData.universityId = universityId;
  if (sessionId !== undefined) updateData.sessionId = sessionId || null;
  if (syllabus !== undefined) updateData.syllabus = syllabus;
  if (courseType !== undefined) updateData.courseType = courseType;
  if (hasSemesters !== undefined) updateData.hasSemesters = hasSemesters;
  if (semesters !== undefined) updateData.semesters = semesters;
  if (specialisations !== undefined) updateData.specialisations = specialisations;
  if (subDepartmentId !== undefined) updateData.subDepartmentId = subDepartmentId;

  const program = await prisma.program.update({ where: { id: req.params.id }, data: updateData });

  if (registrationFee !== undefined || tuitionFee !== undefined || installments !== undefined) {
    const existingFee = await prisma.feeStructure.findFirst({ where: { programId: program.id, feeLevel: 'program' } });
    if (existingFee) {
      const feeData: any = {};
      if (registrationFee !== undefined) feeData.registrationFee = Number(registrationFee);
      if (tuitionFee !== undefined) feeData.tuitionFee = Number(tuitionFee);
      if (billingCycle !== undefined) feeData.billingCycle = billingCycle;
      if (installments !== undefined) feeData.installments = installments;
      await prisma.feeStructure.update({
        where: { id: existingFee.id },
        data: feeData
      });
    } else {
      await prisma.feeStructure.create({
        data: {
          programId: program.id,
          organizationId: req.user.organizationId,
          feeLevel: 'program',
          registrationFee: Number(registrationFee) || 0,
          tuitionFee: Number(tuitionFee) || 0,
          billingCycle: billingCycle || 'per_year',
          installments: installments || []
        }
      });
    }
  }

  res.json({ success: true, data: program });
});
export const deleteProgram = asyncHandler(async (req: AuthRequest, res: Response) => {
  await prisma.program.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});
export const activateProgram = asyncHandler(async (req: AuthRequest, res: Response) => {
  const program = await prisma.program.update({ where: { id: req.params.id }, data: { status: 'active' } });
  res.json({ success: true, data: program });
});

// Study Centers
export const getStudyCenters = asyncHandler(async (req: AuthRequest, res: Response) => {
  const centers = await prisma.studyCenter.findMany({ where: { organizationId: req.user.organizationId } });
  res.json({ success: true, count: centers.length, data: withoutPortalLogins(req.user, centers) });
});
export const getStudyCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  const center = await prisma.studyCenter.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!center) { res.status(404).json({ success: false, message: 'Study center not found' }); return; }
  res.json({ success: true, data: withoutPortalLogins(req.user, [center])[0] });
});
export const createStudyCenter = asyncHandler(async (req: PageRequest, res: Response) => {
  const isSales = (req.user.role === 'sales_admin' || req.user.role === 'sales_sub_admin') || req.user.role === 'employee';
  const { name, code, email, contact, ...rest } = req.body;
  const targetEmail = email || `admin.${code}@example.com`;
  const generatedPassword = `Center@${Math.floor(100000 + Math.random() * 900000)}`;

  const existingCenter = await prisma.studyCenter.findFirst({
    where: {
      organizationId: req.user.organizationId,
      code: code
    }
  });

  if (existingCenter) {
    res.status(400).json({ success: false, message: 'A study center with this code already exists in your organization' });
    return;
  }

  const existingUser = await prisma.user.findUnique({
    where: { email: targetEmail }
  });

  if (existingUser) {
    res.status(400).json({ success: false, message: 'An account with this email already exists. Please use a different email.' });
    return;
  }

  const center = await prisma.studyCenter.create({ 
    data: { 
      ...rest,
      name,
      code,
      email,
      contact,
      organizationId: req.user.organizationId,
      status: 'active',
      referredBy: isSales || req.ownBranchOnly ? req.user.id : (req.body.referredBy || null),
      credentials: { email: targetEmail, password: generatedPassword }
    } 
  });

  const hashedPassword = await hashPassword(generatedPassword);
  const userId = await generateUserId();

  const user = await prisma.user.create({
    data: {
      userId,
      organizationId: req.user.organizationId,
      studyCenterId: center.id,
      email: targetEmail,
      password: hashedPassword,
      name: `${name} Admin`,
      role: 'center_admin',
      phone: contact,
      status: 'active'
    }
  });

  // Respond immediately so UI is not blocked by SMTP connection
  res.status(201).json({ success: true, data: withoutPortalLogins(req.user, [center])[0] });

  // Enqueue credentials email asynchronously
  const portalUrl = await getOrgPortalUrl(req.user.organizationId);
  enqueueNotification({
    type: 'CUSTOM_EMAIL',
    data: {
      to: targetEmail,
      subject: 'Your Study Center Portal Credentials',
      text: `Hello ${name} Admin,\n\nYour study center account has been created.\n\nLogin URL: ${portalUrl}\nEmail: ${targetEmail}\nPassword: ${generatedPassword}\n\nRegards,\nSchool Administration`,
      html: `<p>Hello <strong>${name} Admin</strong>,</p><p>Your study center account has been created.</p><p><strong>Login URL:</strong> <a href="${portalUrl}">${portalUrl}</a><br/><strong>Email:</strong> ${targetEmail}<br/><strong>Password:</strong> ${generatedPassword}</p><p>Regards,<br/>School Administration</p>`,
      organizationId: req.user.organizationId
    }
  });
});

export const updateStudyCenter = asyncHandler(async (req: PageRequest, res: Response) => {
  const centerExists = await prisma.studyCenter.findUnique({ where: { id: req.params.id } });
  if (!centerExists) {
    res.status(404).json({ success: false, message: 'Study center not found' });
    return;
  }

  // Given access edits details only: not the portal login, and approval stays with its own screens
  if (req.ownBranchOnly) {
    delete req.body.credentials;
    delete req.body.status;
  }

  // If credentials.password is updated, hash it and update corresponding User record
  if (req.body.credentials && req.body.credentials.password) {
    const hashedPassword = await hashPassword(req.body.credentials.password);
    await prisma.user.updateMany({
      where: { studyCenterId: req.params.id, role: 'center_admin' },
      data: { password: hashedPassword }
    });
  }

  const center = await prisma.studyCenter.update({
    where: { id: req.params.id },
    data: {
      name: req.body.name,
      code: req.body.code,
      email: req.body.email,
      contact: req.body.contact,
      address: req.body.address,
      status: req.body.status,
      state: req.body.state,
      city: req.body.city,
      ...(req.body.credentials ? { credentials: req.body.credentials } : {}),
    }
  });
  res.json({ success: true, data: withoutPortalLogins(req.user, [center])[0] });
});
export const deleteStudyCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  const centerId = req.params.id;

  // Safely remove all related records before deleting
  await prisma.$transaction(async (tx) => {
    // Delete the center admin user(s) associated with this center FIRST
    await tx.user.deleteMany({ where: { studyCenterId: centerId, role: 'center_admin' } });
    
    // Nullify optional references
    await tx.student.updateMany({ where: { centerId }, data: { centerId: null } });
    await tx.invoice.updateMany({ where: { centerId }, data: { centerId: null } });
    await tx.enrollment.updateMany({ where: { studyCenterId: centerId }, data: { studyCenterId: null } });
    await tx.admissionSession.updateMany({ where: { studyCenterId: centerId }, data: { studyCenterId: null } });
    
    // Unlink any OTHER users that might have been tied to it
    await tx.user.updateMany({ where: { studyCenterId: centerId }, data: { studyCenterId: null } });
    
    // Delete child records
    await tx.walletTopUp.deleteMany({ where: { studyCenterId: centerId } });
    await tx.studyCenterWallet.deleteMany({ where: { studyCenterId: centerId } });
    await tx.programAllocation.deleteMany({ where: { centerId } });
    await tx.sessionRequest.deleteMany({ where: { centerId } });
    await tx.target.deleteMany({ where: { centerId } });
    
    // Finally delete the center
    await tx.studyCenter.delete({ where: { id: centerId } });
  });

  res.json({ success: true, data: {} });
});
export const approveStudyCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  const center = await prisma.studyCenter.update({ where: { id: req.params.id }, data: { status: 'active' } });
  res.json({ success: true, data: withoutPortalLogins(req.user, [center])[0] });
});
export const suspendStudyCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  const center = await prisma.studyCenter.update({ where: { id: req.params.id }, data: { status: 'suspended' } });
  res.json({ success: true, data: withoutPortalLogins(req.user, [center])[0] });
});

// Admission Sessions
export const getAdmissionSessions = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { universityId } = req.query;
  const where: any = { organizationId: req.user.organizationId };
  if (universityId) {
    where.universityId = String(universityId);
  }
  const sessions = await prisma.admissionSession.findMany({
    where,
    include: {
      program: { select: { id: true, name: true, code: true } },
      university: { select: { id: true, name: true, code: true } },
    },
    orderBy: { createdAt: 'desc' }
  });
  res.json({ success: true, count: sessions.length, data: sessions });
});
/** The session named in the URL, only within the caller's organization */
const ownSession = (req: AuthRequest) => ({
  id: req.params.id,
  ...(req.user.role !== 'superadmin' && { organizationId: req.user.organizationId })
});

const sessionMissing = async (req: AuthRequest, res: Response): Promise<boolean> => {
  if (await prisma.admissionSession.findFirst({ where: ownSession(req), select: { id: true } })) return false;
  res.status(404).json({ success: false, message: 'Session not found' });
  return true;
};

export const getAdmissionSession = asyncHandler(async (req: AuthRequest, res: Response) => {
  const session = await prisma.admissionSession.findFirst({ where: ownSession(req) });
  res.json({ success: true, data: session });
});
export const createAdmissionSession = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { examDate, universityId, ...rest } = req.body;
  const data: any = { ...rest, organizationId: req.user.organizationId, createdBy: req.user.id };
  
  if (universityId) data.universityId = universityId;
  if (req.user.role === 'ops_admin') {
    data.status = 'pending';
  }
  if (data.startDate) data.startDate = new Date(data.startDate);
  if (data.endDate) data.endDate = new Date(data.endDate);

  if (data.programId && !data.universityId) {
    const program = await prisma.program.findUnique({ where: { id: data.programId } });
    if (program) data.universityId = program.universityId;
  }
  
  const session = await prisma.admissionSession.create({ data });
  res.status(201).json({ success: true, data: session });
});

export const updateAdmissionSession = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { examDate, universityId, ...rest } = req.body;
  const data: any = { ...rest };
  
  if (universityId !== undefined) data.universityId = universityId;
  if (req.user.role === 'ops_admin') {
    delete data.status;
  }
  if (data.startDate) data.startDate = new Date(data.startDate);
  if (data.endDate) data.endDate = new Date(data.endDate);
  
  if (data.programId && !data.universityId) {
    const program = await prisma.program.findUnique({ where: { id: data.programId } });
    if (program) data.universityId = program.universityId;
  }
  
  if (await sessionMissing(req, res)) return;
  delete data.organizationId;
  const session = await prisma.admissionSession.update({ where: { id: req.params.id }, data });
  res.json({ success: true, data: session });
});
export const deleteAdmissionSession = asyncHandler(async (req: AuthRequest, res: Response) => {
  const sessionId = req.params.id;
  if (await sessionMissing(req, res)) return;
  // Nullify sessionId on any enrollments referencing this session before deleting
  await prisma.enrollment.updateMany({ where: { sessionId }, data: { sessionId: null as any } });
  await prisma.admissionSession.delete({ where: { id: sessionId } });
  res.json({ success: true, data: {} });
});
export const approveAdmissionSession = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (await sessionMissing(req, res)) return;
  const session = await prisma.admissionSession.update({ where: { id: req.params.id }, data: { status: 'approved', approvedBy: req.user.id, approvedAt: new Date() } });
  res.json({ success: true, data: session });
});

// Internal Marks
export const getInternalMarks = asyncHandler(async (req: AuthRequest, res: Response) => {
  const marks = await prisma.internalMark.findMany({ where: { organizationId: req.user.organizationId }, include: { student: true } });
  res.json({ success: true, count: marks.length, data: marks });
});
export const createInternalMark = asyncHandler(async (req: AuthRequest, res: Response) => {
  const mark = await prisma.internalMark.create({ data: { ...req.body, organizationId: req.user.organizationId, enteredBy: req.user.id } });
  res.status(201).json({ success: true, data: mark });
});
export const updateInternalMark = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.internalMark.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!exists) { res.status(404).json({ success: false, message: 'Internal mark not found' }); return; }
  const { subject, marks, maxMarks, examType, remarks } = req.body;
  const updateData: any = {};
  if (subject !== undefined) updateData.subject = subject;
  if (marks !== undefined) updateData.marks = Number(marks);
  if (maxMarks !== undefined) updateData.maxMarks = Number(maxMarks);
  if (examType !== undefined) updateData.examType = examType;
  if (remarks !== undefined) updateData.remarks = remarks;
  const mark = await prisma.internalMark.update({ where: { id: req.params.id }, data: updateData });
  res.json({ success: true, data: mark });
});
export const deleteInternalMark = asyncHandler(async (req: AuthRequest, res: Response) => {
  await prisma.internalMark.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});

// Announcements
export const getAnnouncements = asyncHandler(async (req: AuthRequest, res: Response) => {
  const announcements = await prisma.announcement.findMany({ where: { organizationId: req.user.organizationId }, orderBy: { createdAt: 'desc' } });
  res.json({ success: true, count: announcements.length, data: announcements });
});
export const getAnnouncement = asyncHandler(async (req: AuthRequest, res: Response) => {
  const announcement = await prisma.announcement.findFirst({
    where: { id: req.params.id, ...(req.user.role !== 'superadmin' && { organizationId: req.user.organizationId }) }
  });
  res.json({ success: true, data: announcement });
});
export const createAnnouncement = asyncHandler(async (req: AuthRequest, res: Response) => {
  const announcement = await prisma.announcement.create({ data: { ...req.body, organizationId: req.user.organizationId, createdById: req.user.id } });
  res.status(201).json({ success: true, data: announcement });
});
export const updateAnnouncement = asyncHandler(async (req: AuthRequest, res: Response) => {
  const exists = await prisma.announcement.findFirst({ where: { id: req.params.id, organizationId: req.user.organizationId } });
  if (!exists) { res.status(404).json({ success: false, message: 'Announcement not found' }); return; }
  const { title, content, type, targetAudience, expiresAt } = req.body;
  const updateData: any = {};
  if (title !== undefined) updateData.title = title;
  if (content !== undefined) updateData.content = content;
  if (type !== undefined) updateData.type = type;
  if (targetAudience !== undefined) updateData.targetAudience = targetAudience;
  if (expiresAt !== undefined) updateData.expiresAt = new Date(expiresAt);
  const announcement = await prisma.announcement.update({ where: { id: req.params.id }, data: updateData });
  res.json({ success: true, data: announcement });
});
export const deleteAnnouncement = asyncHandler(async (req: AuthRequest, res: Response) => {
  await prisma.announcement.delete({ where: { id: req.params.id } });
  res.json({ success: true, data: {} });
});

// Onboarding
export const getPendingVerificationCenters = asyncHandler(async (req: AuthRequest, res: Response) => {
  const centers = await prisma.studyCenter.findMany({ where: { organizationId: req.user.organizationId, status: 'pending_verification' } });
  res.json({ success: true, data: withoutPortalLogins(req.user, centers) });
});
export const verifyCenter = asyncHandler(async (req: AuthRequest, res: Response) => {
  const center = await prisma.studyCenter.update({ where: { id: req.params.id }, data: { status: 'verified' } });
  res.json({ success: true, data: withoutPortalLogins(req.user, [center])[0] });
});

// Allocations
const subAdminInOrganization = async (userId: unknown, organizationId: string) =>
  !userId || Boolean(await prisma.user.findFirst({ where: { id: String(userId), organizationId }, select: { id: true } }));

export const getProgramAllocations = asyncHandler(async (req: AuthRequest, res: Response) => {
  const allocations = await prisma.programAllocation.findMany({ 
    where: { centerId: req.params.id, ...(req.user.role !== 'superadmin' && { organizationId: req.user.organizationId }) }, 
    include: { program: { include: { university: true } } } 
  });
  res.json({ success: true, data: allocations });
});
export const allocateProgram = asyncHandler(async (req: PageRequest, res: Response) => {
  const { programId, programIds, opsSubAdminId } = req.body;
  const centerId = req.params.id;
  const named = Array.isArray(programIds) ? programIds : programId ? [programId] : [];
  const owned = await prisma.program.count({ where: { id: { in: named }, organizationId: req.user.organizationId } });
  if (owned !== new Set(named).size || !(await subAdminInOrganization(opsSubAdminId, req.user.organizationId))) {
    res.status(404).json({ success: false, message: 'Program or person not found' });
    return;
  }
  
  if (programIds && Array.isArray(programIds)) {
    // Sync allocations: delete ones not in programIds, add ones that are missing
    const existing = await prisma.programAllocation.findMany({
      where: { centerId }
    });
    const existingIds = existing.map(a => a.programId);
    
    const toAddIds = programIds.filter(id => !existingIds.includes(id));
    
    
    if (toAddIds.length > 0) {
      // Find an existing opsSubAdminId to reuse if it wasn't provided, to keep it consistent
      const firstExisting = existing.find(a => a.opsSubAdminId);
      const assignedSubAdmin = opsSubAdminId || firstExisting?.opsSubAdminId || null;
      
      await prisma.programAllocation.createMany({
        data: toAddIds.map(pid => ({
          programId: pid,
          centerId,
          organizationId: req.user.organizationId,
          allocatedBy: req.user.id,
          opsSubAdminId: assignedSubAdmin
        }))
      });
    }
    
    res.status(201).json({ success: true, message: 'Programs allocated successfully' });
  } else if (programId) {
    const existing = await prisma.programAllocation.findFirst({ where: { centerId, programId } });
    if (existing) {
      res.status(400).json({ success: false, message: 'Program already allocated' });
      return;
    }
    const allocation = await prisma.programAllocation.create({ 
      data: { programId, centerId, organizationId: req.user.organizationId, allocatedBy: req.user.id, opsSubAdminId: opsSubAdminId || null } 
    });
    res.status(201).json({ success: true, data: allocation });
  } else {
    res.status(400).json({ success: false, message: 'Please provide programId or programIds' });
  }
});

export const updateCenterOpsSubAdmin = asyncHandler(async (req: PageRequest, res: Response) => {
  const { opsSubAdminId } = req.body;
  if (!(await subAdminInOrganization(opsSubAdminId, req.user.organizationId))) {
    res.status(404).json({ success: false, message: 'Person not found' });
    return;
  }
  await prisma.programAllocation.updateMany({ 
    where: { centerId: req.params.id }, 
    data: { opsSubAdminId: opsSubAdminId || null } 
  });
  res.json({ success: true, message: 'Ops Sub-Admin updated for all programs in this partner' });
});
export const removeAllocation = asyncHandler(async (req: PageRequest, res: Response) => {
  const removed = await prisma.programAllocation.deleteMany({ where: { id: req.params.allocId, centerId: req.params.id } });
  if (!removed.count) {
    res.status(404).json({ success: false, message: 'Allocation not found' });
    return;
  }
  res.json({ success: true, data: {} });
});
