import { Request, Response } from 'express';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { setVideoBlock } from '../utils/videoBlock.js';
import { isIncharge, parseInchargeIds } from '../utils/incharge.js';

export const getClassesByCenter = asyncHandler(async (req: Request, res: Response) => {
  const { centerId } = req.params;
  const user = (req as any).user;
  const organizationId = user.organizationId;

  if (!organizationId) {
    return res.status(400).json({ success: false, message: 'Organization ID is required' });
  }

  const classes = await prisma.academicClass.findMany({
    where: { academicCenterId: centerId, organizationId },
    include: {
      incharge: {
        select: {
          id: true,
          name: true,
          email: true
        }
      }
    },
    orderBy: { createdAt: 'desc' }
  });

  // inchargeIds is a plain list of faculty ids: look the names up once for all classes
  const facultyIds = [...new Set(classes.flatMap((c) => c.inchargeIds))];
  const faculty = facultyIds.length
    ? await prisma.faculty.findMany({ where: { id: { in: facultyIds }, organizationId }, select: { id: true, name: true, email: true } })
    : [];
  const byId = new Map(faculty.map((f) => [f.id, f]));
  const data = classes.map((c) => ({ ...c, incharges: c.inchargeIds.map((id) => byId.get(id)).filter(Boolean) }));

  res.json({ success: true, data });
});

export const createClass = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as any).user;
  const organizationId = user.organizationId;
  const { name, academicCenterId, programIds, status } = req.body;
  const inchargeIds = parseInchargeIds(req.body.inchargeIds, req.body.inchargeId);

  if (!name || !academicCenterId) {
    return res.status(400).json({ success: false, message: 'Name and academic center ID are required' });
  }

  // Validate that center exists and belongs to the org
  const center = await prisma.academicCenter.findFirst({
    where: { id: academicCenterId, organizationId }
  });

  if (!center) {
    return res.status(404).json({ success: false, message: 'Academic center not found' });
  }

  // Optional: Ensure programIds being assigned are actually part of the center's programIds
  if (programIds && programIds.length > 0) {
    const invalidPrograms = programIds.filter((p: string) => !center.programIds.includes(p));
    if (invalidPrograms.length > 0) {
      return res.status(400).json({ success: false, message: 'Cannot assign programs that are not offered by the academic center' });
    }
  }


  if (inchargeIds.length > 0) {
    const found = await prisma.faculty.count({ where: { id: { in: inchargeIds }, organizationId } });
    if (found !== inchargeIds.length) {
      return res.status(400).json({ success: false, message: 'One or more selected principals were not found' });
    }
  }

  const academicClass = await prisma.academicClass.create({
    data: {
      name,
      academicCenterId,
      programIds: programIds || [],
      status: status || 'active',
      inchargeId: inchargeIds[0] ?? null,
      inchargeIds,
      organizationId,
      ...(center.type === 'online' && {
        batches: {
          create: [{
            name: 'Global Online Batch',
            status: 'active',
            organizationId
          }]
        }
      })
    }
  });

  res.status(201).json({ success: true, data: academicClass, message: 'Academic class created successfully' });
});

export const updateClass = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const user = (req as any).user;
  const organizationId = user.organizationId;
  const { name, programIds, status } = req.body;
  const inchargeIds = parseInchargeIds(req.body.inchargeIds, req.body.inchargeId);

  const existingClass = await prisma.academicClass.findFirst({
    where: { id, organizationId },
    include: { academicCenter: true }
  });

  if (!existingClass) {
    return res.status(404).json({ success: false, message: 'Academic class not found' });
  }

  if (programIds && programIds.length > 0) {
    const invalidPrograms = programIds.filter((p: string) => !existingClass.academicCenter.programIds.includes(p));
    if (invalidPrograms.length > 0) {
      return res.status(400).json({ success: false, message: 'Cannot assign programs that are not offered by the academic center' });
    }
  }


  if (inchargeIds.length > 0) {
    const found = await prisma.faculty.count({ where: { id: { in: inchargeIds }, organizationId } });
    if (found !== inchargeIds.length) {
      return res.status(400).json({ success: false, message: 'One or more selected principals were not found' });
    }
  }

  const academicClass = await prisma.academicClass.update({
    where: { id },
    data: {
      name,
      programIds,
      status,
      inchargeId: inchargeIds[0] ?? null,
      inchargeIds
    }
  });

  res.json({ success: true, data: academicClass, message: 'Academic class updated successfully' });
});

export const deleteClass = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const user = (req as any).user;
  const organizationId = user.organizationId;
  const reason = req.body.reason || req.headers['x-delete-reason'];

  const existingClass = await prisma.academicClass.findFirst({
    where: { id, organizationId }
  });

  if (!existingClass) {
    return res.status(404).json({ success: false, message: 'Academic class not found' });
  }

  if (user.role !== 'ceo' && user.role !== 'superadmin' && reason) {
    const requestData: any = {
      organization: { connect: { id: organizationId } },
      entityType: 'academic-class',
      entityId: id,
      requestType: 'delete',
      reason: reason as string
    };
    
    if (user.role === 'faculty') {
      requestData.faculty = { connect: { id: user.id } };
    } else {
      requestData.user = { connect: { id: user.id } };
    }

    await prisma.editDeleteRequest.create({
      data: requestData
    });
    return res.status(202).json({ success: true, message: 'Delete request sent to CEO for approval' });
  }

  await prisma.academicClass.delete({
    where: { id }
  });

  res.json({ success: true, message: 'Academic class deleted successfully' });
});


// @desc    Get transfer history for an academic class
// @route   GET /api/v1/academic-classes/:id/transfer-history
// @access  Private
export const getTransferHistory = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const user = (req as any).user;
  const organizationId = user.organizationId;

  if (!organizationId) {
    return res.status(400).json({ success: false, message: 'Organization ID is required' });
  }

  if (user.role === 'faculty') {
    const academicClass = await prisma.academicClass.findFirst({
      where: { id, organizationId }
    });
    if (!academicClass || !isIncharge(academicClass, user.id)) {
      return res.status(403).json({ success: false, message: 'Only the principal in charge can view transfer history' });
    }
  }

  const history = await prisma.studentBatchTransfer.findMany({
    where: {
      academicClassId: id,
      organizationId
    },
    include: {
      student: { select: { name: true, enrollmentNo: true } },
      fromBatch: { select: { name: true } },
      toBatch: { select: { name: true } },
      transferredBy: { select: { name: true } }
    },
    orderBy: { createdAt: 'desc' }
  });

  res.json({ success: true, data: history });
});


/** A class's students: allocated to one of its batches, or enrolled in one of its programs */
const classStudentsWhere = (organizationId: string, cls: { programIds: string[]; batches: { id: string }[] }) => ({
  organizationId,
  status: { not: 'rejected' },
  OR: [
    { programId: { in: cls.programIds } },
    { academicBatchId: { in: cls.batches.map((b) => b.id) } }
  ]
});

/** The class, if the caller may manage its students' videos: faculty must be in charge of an online class */
const videoClass = async (req: Request) => {
  const user = (req as any).user;
  const cls = await prisma.academicClass.findFirst({
    where: { id: req.params.id, organizationId: user.organizationId },
    select: { programIds: true, inchargeId: true, inchargeIds: true, batches: { select: { id: true } }, academicCenter: { select: { type: true } } }
  });
  if (!cls) return null;
  if (user.role === 'faculty' && (cls.academicCenter?.type !== 'online' || !isIncharge(cls, user.id))) return null;
  return cls;
};

/** Of these people, the ones who are faculty: a block placed by anyone else is an admin's */
const facultyAmong = async (ids: (string | null)[]) => {
  const wanted = ids.filter(Boolean) as string[];
  const found = wanted.length ? await prisma.faculty.findMany({ where: { id: { in: wanted } }, select: { id: true } }) : [];
  return new Set(found.map((f) => f.id));
};

// @desc    Students of an online class, a page at a time
// @route   GET /api/v1/academic-classes/:id/students?page=&limit=&search=
// @access  Private (org admin, or the class's principal in charge)
export const getClassStudents = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as any).user;
  const academicClass = await videoClass(req);
  if (!academicClass) {
    return res.status(404).json({ success: false, message: 'Academic class not found' });
  }
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 10));
  const search = String(req.query.search || '').trim();
  const where = {
    AND: [
      classStudentsWhere(user.organizationId, academicClass),
      ...(search ? [{ OR: ['name', 'email', 'enrollmentNo'].map((field) => ({ [field]: { contains: search, mode: 'insensitive' as const } })) }] : [])
    ]
  };

  const [students, total] = await Promise.all([
    prisma.student.findMany({
      where,
      select: {
        id: true, name: true, enrollmentNo: true,
        program: { select: { name: true } },
        videoBlocked: true, videoBlockReason: true, videoBlockedBy: true
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * limit,
      take: limit
    }),
    prisma.student.count({ where })
  ]);

  const faculty = user.role === 'faculty' ? await facultyAmong(students.map((s) => s.videoBlockedBy)) : null;
  const data = students.map(({ videoBlockedBy, ...s }) => ({
    ...s,
    adminBlocked: Boolean(faculty && s.videoBlocked && !faculty.has(videoBlockedBy || ''))
  }));
  res.json({ success: true, data, total });
});

// @route   PUT /api/v1/academic-classes/:id/students/:studentId/video-block  { blocked, reason? }
// @access  Private (the class's principal in charge)
export const setClassStudentVideoBlock = asyncHandler(async (req: Request, res: Response) => {
  const user = (req as any).user;
  const academicClass = await videoClass(req);
  const student = academicClass && await prisma.student.findFirst({
    where: { AND: [classStudentsWhere(user.organizationId, academicClass), { id: req.params.studentId }] },
    select: { id: true, videoBlocked: true, videoBlockedBy: true }
  });
  if (!student) {
    return res.status(404).json({ success: false, message: 'Student not found in your class' });
  }
  if (student.videoBlocked && !(await facultyAmong([student.videoBlockedBy])).size) {
    return res.status(403).json({ success: false, message: 'This student was blocked by an administrator, who must change it' });
  }
  res.json({ success: true, ...(await setVideoBlock(student, user, req.body, req.ip)) });
});


// @desc    Everything faculty have uploaded to a class: modules, lessons, videos, materials and trial videos
// @route   GET /api/v1/academic-classes/:id/content
// @access  Private (org admin)
export const getClassContent = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const organizationId = (req as any).user.organizationId;

  const academicClass = await prisma.academicClass.findFirst({ where: { id, organizationId }, select: { id: true, name: true, inchargeIds: true } });
  if (!academicClass) {
    return res.status(404).json({ success: false, message: 'Academic class not found' });
  }
  const incharges = academicClass.inchargeIds.length
    ? await prisma.faculty.findMany({ where: { id: { in: academicClass.inchargeIds }, organizationId }, select: { id: true, name: true } })
    : [];

  const lessonSelect = {
    id: true, title: true, description: true, order: true, videoUrl: true, createdAt: true, updatedAt: true, classSubModuleId: true,
    faculty: { select: { id: true, name: true } },
    materials: {
      where: { isActive: true },
      orderBy: { createdAt: 'asc' as const },
      select: { id: true, title: true, fileName: true, fileUrl: true, createdAt: true, faculty: { select: { id: true, name: true } } }
    }
  };

  const [modules, trialVideos] = await Promise.all([
    prisma.classModule.findMany({
      where: { academicClassId: id, organizationId },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      select: {
        id: true, title: true, description: true, order: true,
        subModules: {
          orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
          select: { id: true, title: true, description: true, order: true, lessons: { orderBy: [{ order: 'asc' }, { createdAt: 'asc' }], select: lessonSelect } }
        },
        lessons: { where: { classSubModuleId: null }, orderBy: [{ order: 'asc' }, { createdAt: 'asc' }], select: lessonSelect }
      }
    }),
    prisma.classTrialVideo.findMany({
      where: { academicClassId: id, organizationId },
      orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, title: true, description: true, videoUrl: true, createdAt: true }
    })
  ]);

  res.json({ success: true, data: { classId: academicClass.id, className: academicClass.name, incharges, modules, trialVideos } });
});
