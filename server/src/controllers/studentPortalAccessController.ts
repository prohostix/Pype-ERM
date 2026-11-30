/** Student Portal Management: who has portal access, and sending them their login details. */
import { Response } from 'express';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { StudentRequest } from '../access/studentGuard.js';
import { studentBranchWhere } from '../access/studentRules.js';
import { comparePassword, generateUserId, hashPassword } from '../utils/authUtils.js';
import { isOwnStudentAccount } from '../utils/userGuards.js';
import { sendBrandedStudentCredentials } from '../utils/emailService.js';
import { recordCommunicationAudit } from '../utils/communicationAudit.js';
import { applyStudentScope } from './studentController.js';

/** The students this caller may see, the same set as the Students list. */
const visibleStudents = async (req: StudentRequest) => {
  const scope: any = { organizationId: req.user.organizationId };
  await applyStudentScope({ user: req.user, query: {} }, scope);
  const and: any[] = [scope];
  if (req.studentLimits) and.push(studentBranchWhere(req.studentLimits.branchId));
  return and;
};

const sentCredentials = (organizationId: string) => ({
  organizationId, type: 'email', category: 'STUDENT_CREDENTIALS', status: 'sent'
});

export const getPortalAccessList = asyncHandler(async (req: StudentRequest, res: Response) => {
  const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
  const limit = Math.max(1, Math.min(100, parseInt(req.query.limit as string, 10) || 10));
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const sent = req.query.sent;
  const organizationId = req.user.organizationId;

  const visible = await visibleStudents(req);
  const and = [...visible];
  if (status) and.push({ status });
  if (search) {
    and.push({ OR: ['name', 'email', 'enrollmentNo'].map(field => ({ [field]: { contains: search, mode: 'insensitive' } })) });
  }
  if (sent === 'yes' || sent === 'no') {
    const logs = await prisma.communicationLog.findMany({ where: sentCredentials(organizationId), distinct: ['recipient'], select: { recipient: true } });
    const emails = logs.map(l => l.recipient).filter((e): e is string => Boolean(e));
    and.push(sent === 'yes' ? { email: { in: emails } } : { email: { notIn: emails } });
  }
  const where = { AND: and };
  const hideCredentials = Boolean(req.studentLimits?.hideCredentials);

  const [students, total, statuses] = await Promise.all([
    prisma.student.findMany({
      where,
      select: {
        id: true, name: true, email: true, enrollmentNo: true, status: true, videoBlocked: true, videoBlockReason: true,
        credentials: !hideCredentials, program: { select: { name: true } }
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit
    }),
    prisma.student.count({ where }),
    prisma.student.groupBy({ by: ['status'], where: { AND: visible }, orderBy: { status: 'asc' } })
  ]);

  const lastSent = students.length
    ? await prisma.communicationLog.groupBy({
        by: ['recipient'],
        where: { ...sentCredentials(organizationId), recipient: { in: students.map(s => s.email) } },
        _max: { createdAt: true }
      })
    : [];
  const sentAt = new Map(lastSent.map(l => [l.recipient, l._max.createdAt]));

  res.status(200).json({
    success: true,
    data: students.map(s => ({ ...s, credentialsSentAt: sentAt.get(s.email) || null })),
    total,
    page,
    limit,
    statuses: statuses.map(s => s.status)
  });
});

/**
 * Emails an active student their login details. The saved password is sent only if it still opens the
 * account; otherwise a new one is set, so the mail never carries a password that does not work.
 */
export const sendPortalCredentials = asyncHandler(async (req: StudentRequest, res: Response) => {
  const fail = (code: number, message: string) => res.status(code).json({ success: false, message });
  const student = await prisma.student.findFirst({
    where: { AND: [...(await visibleStudents(req)), { id: req.params.id }] },
    select: { id: true, name: true, email: true, phone: true, status: true, credentials: true, admissionNo: true, organizationId: true }
  });
  if (!student) return fail(404, 'Student not found');
  if (student.status !== 'active') return fail(409, 'Login details can be sent only after the student is active');

  let user = await prisma.user.findUnique({ where: { email: student.email } });
  if (user && !isOwnStudentAccount(user, student.organizationId)) {
    return fail(409, 'This email belongs to a staff or another organization\'s account, so login details cannot be sent');
  }

  const saved = (student.credentials as any)?.password;
  let password: string = typeof saved === 'string' && !saved.startsWith('(') ? saved : '';
  if (!user || !password || !(await comparePassword(password, user.password))) {
    // An account that does not exist yet can simply take the saved password
    if (user || !password) password = `Student@${Math.floor(100000 + Math.random() * 900000)}`;
    const hashed = await hashPassword(password);
    user = user
      ? await prisma.user.update({ where: { id: user.id }, data: { password: hashed } })
      : await prisma.user.create({
          data: {
            userId: await generateUserId(), organizationId: student.organizationId, email: student.email, password: hashed,
            name: student.name, role: 'student', phone: student.phone || '', status: 'active'
          }
        });
  }
  if (user.status !== 'active') await prisma.user.update({ where: { id: user.id }, data: { status: 'active' } });
  await prisma.student.update({ where: { id: student.id }, data: { credentials: { email: student.email, password } } });

  const userId = user.userId || student.admissionNo || undefined;
  const sent = await sendBrandedStudentCredentials({
    to: student.email, recipientName: student.name, email: student.email, password, userId, organizationId: student.organizationId
  });
  await recordCommunicationAudit({
    organizationId: student.organizationId,
    sentBy: req.user.id,
    type: 'email',
    recipient: student.email,
    recipientName: student.name,
    subject: 'Student Portal Access Credentials',
    category: 'STUDENT_CREDENTIALS',
    content: `Student credentials for ${student.name} (ID: ${userId || 'Student'})`,
    status: sent ? 'sent' : 'failed',
    errorMessage: sent ? undefined : 'Email delivery failed',
    metadata: { to: student.email, recipientName: student.name, email: student.email, password, userId }
  });

  if (!sent) return fail(502, 'The email could not be delivered. Check the SMTP settings.');
  res.status(200).json({ success: true, message: `Login details sent to ${student.email}` });
});
