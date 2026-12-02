import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { createNotification } from './notificationController.js';
import { NotificationType } from '../generated/client/index.js';
import { resolveTargetName } from '../utils/resolveEntity.js';
import { deleteStudentAndDisableLogin } from '../utils/studentDeletion.js';
import { partnerBranchWhere, type PageRequest } from '../access/pageGuard.js';

export const submitEditDeleteRequest = asyncHandler(async (req: PageRequest, res: Response) => {
  const requestData: any = {
    ...req.body,
    organization: { connect: { id: req.user.organizationId } },
    status: 'pending_manager'
  };

  if (req.user.role === 'faculty') {
    requestData.faculty = { connect: { id: req.user.id } };
  } else {
    requestData.user = { connect: { id: req.user.id } };
  }

  // Someone given Program Allocation may only name an allocation of their branch's partners
  if (req.ownBranchOnly) {
    const allocation = await prisma.programAllocation.findFirst({
      where: { id: String(req.body.entityId || ''), organizationId: req.user.organizationId },
      select: { centerId: true }
    });
    const reachable = allocation && (await prisma.studyCenter.findFirst({
      where: { id: allocation.centerId, ...partnerBranchWhere(req.user.branchId) },
      select: { id: true }
    }));
    if (!reachable) {
      res.status(404).json({ success: false, message: 'Allocation not found' });
      return;
    }
  }

  const request = await prisma.editDeleteRequest.create({
    data: requestData
  });
  res.status(201).json({ success: true, data: request });
});

export const getEditDeleteRequests = asyncHandler(async (req: AuthRequest, res: Response) => {
  const role = req.user.role;
  const orgId = req.user.organizationId;

  // Build status filter based on role
  let statusFilter: string[] = [];
  if (role === 'superadmin' || role === 'org_admin') {
    // Superadmin/org_admin see everything
    statusFilter = ['pending_manager', 'pending_ceo', 'approved', 'rejected'];
  } else if (role === 'ceo' || role === 'general_manager') {
    // CEO sees both pending_manager and pending_ceo
    statusFilter = ['pending_manager', 'pending_ceo', 'approved', 'rejected'];
  } else {
    // Managers / finance see pending_manager
    statusFilter = ['pending_manager', 'approved', 'rejected'];
  }

  const whereClause: any = {
    status: { in: statusFilter }
  };

  if (orgId && role !== 'superadmin') {
    whereClause.organizationId = orgId;
  }

  const requests = await prisma.editDeleteRequest.findMany({
    where: whereClause,
    include: {
      user: {
        select: { id: true, name: true, email: true, role: true }
      },
      faculty: {
        select: { id: true, name: true, email: true }
      }
    },
    orderBy: { createdAt: 'desc' }
  });

  const resolvedRequests = await Promise.all(
    requests.map(async (r: any) => {
      const targetName = await resolveTargetName(r.entityId);
      const requester = r.user || (r.faculty ? { ...r.faculty, role: 'faculty' } : null);
      return { ...r, user: requester, targetName };
    })
  );

  res.json({ success: true, count: resolvedRequests.length, data: resolvedRequests });
});

export const getEditDeleteRequest = asyncHandler(async (req: AuthRequest, res: Response) => {
  const request = await prisma.editDeleteRequest.findUnique({
    where: { id: req.params.id },
    include: {
      user: { select: { id: true, name: true } },
      faculty: { select: { id: true, name: true } }
    }
  });
  if (request && !request.user && request.faculty) {
    (request as any).user = { ...request.faculty, role: 'faculty' };
  }
  res.json({ success: true, data: request });
});

/**
 * Execute the actual deletion using Prisma directly, based on entityType and entityId URL.
 * entityId is stored as a path like /api/v1/students/abc123
 * We parse it to determine which table and which record ID to delete.
 */
async function executeApprovedDeletion(entityId: string, organizationId: string, entityType?: string): Promise<{ success: boolean; error?: string }> {
  try {
    const parts = entityId.split('?')[0].split('/').filter(Boolean);
    // Strip /api/v1 prefix
    if (parts[0] === 'api' && parts[1] === 'v1') parts.splice(0, 2);

    // If entityId was just a UUID (no slashes), id is just the entityId
    const isUrl = entityId.includes('/');
    const id = isUrl ? parts[parts.length - 1] : entityId;
    const endpoint = isUrl ? parts[0] : (entityType || '');
    const sub = isUrl ? parts[1] : '';

    if (!id) return { success: false, error: 'Cannot parse entity ID' };

    if (endpoint === 'faculty-portal' && sub === 'trial-videos') {
      await prisma.classTrialVideo.deleteMany({ where: { id, organizationId } });
      return { success: true };
    }
    if (endpoint === 'faculty-portal' && sub === 'doubts') {
      await prisma.lessonDoubt.deleteMany({ where: { id, organizationId } });
      return { success: true };
    }

    // Support new entityTypes directly
    if (entityType === 'academic-batch' || endpoint === 'academic-batches') {
      // Unlink students
      await prisma.student.updateMany({
        where: { academicBatchId: id },
        data: { academicBatchId: null }
      });
      // Delete sessions
      await prisma.academicSession.deleteMany({
        where: { academicBatchId: id }
      });
      // Now delete the batch
      await prisma.academicBatch.delete({ where: { id } });
      return { success: true };
    } else if (entityType === 'academic-center' || endpoint === 'academic-centers') {
      await prisma.academicCenter.delete({ where: { id } });
      return { success: true };
    } else if (entityType === 'academic-class' || endpoint === 'academic-classes') {
      await prisma.academicClass.delete({ where: { id } });
      return { success: true };
    } else if (entityType === 'program_allocation' || endpoint === 'program_allocation') {
      await prisma.programAllocation.delete({ where: { id } });
      return { success: true };
    } else if (
      entityType === 'class_module' ||
      (endpoint === 'faculty-portal' && sub === 'modules') ||
      (endpoint === 'modules')
    ) {
      const moduleId = (isUrl && parts[0] === 'faculty-portal' && parts[2]) ? parts[2] : id;
      await prisma.academicSession.deleteMany({
        where: { classModuleId: moduleId }
      });
      await prisma.classModule.delete({ where: { id: moduleId } });
      return { success: true };
    } else if (
      entityType === 'class_submodule' ||
      (endpoint === 'faculty-portal' && sub === 'submodules') ||
      (endpoint === 'submodules')
    ) {
      const subModuleId = (isUrl && parts[0] === 'faculty-portal' && parts[2]) ? parts[2] : id;
      const lessons = await prisma.moduleLesson.findMany({
        where: { classSubModuleId: subModuleId },
        select: { id: true }
      });
      const lessonIds = lessons.map(l => l.id);
      if (lessonIds.length > 0) {
        await prisma.academicSession.deleteMany({
          where: { moduleLessonId: { in: lessonIds } }
        });
      }
      await prisma.classSubModule.delete({ where: { id: subModuleId } });
      return { success: true };
    } else if (
      entityType === 'lesson_assessment' ||
      (endpoint === 'faculty-portal' && sub === 'lessons' && parts.includes('assessment')) ||
      parts.includes('assessment')
    ) {
      let targetLessonId = id;
      if (isUrl) {
        const assessIdx = parts.indexOf('assessment');
        if (assessIdx > 0) {
          targetLessonId = parts[assessIdx - 1];
        }
      }
      await prisma.assessment.deleteMany({
        where: {
          OR: [
            { lessonId: targetLessonId },
            { id: targetLessonId },
            { id: id }
          ]
        }
      });
      return { success: true };
    } else if (
      entityType === 'module_lesson' ||
      (endpoint === 'faculty-portal' && sub === 'lessons') ||
      (endpoint === 'lessons')
    ) {
      const lessonId = (isUrl && parts[0] === 'faculty-portal' && parts[2]) ? parts[2] : id;
      await prisma.academicSession.deleteMany({
        where: { moduleLessonId: lessonId }
      });
      await prisma.moduleLesson.delete({ where: { id: lessonId } });
      return { success: true };
    } else if (
      entityType === 'class_material' ||
      (endpoint === 'faculty-portal' && sub === 'materials') ||
      (endpoint === 'materials')
    ) {
      const materialId = (isUrl && parts[0] === 'faculty-portal' && parts[2]) ? parts[2] : id;
      await prisma.classMaterial.delete({ where: { id: materialId } });
      return { success: true };
    }

    if (endpoint === 'students') {
      await deleteStudentAndDisableLogin(id);
    } else if (endpoint === 'users') {
      await prisma.user.update({ where: { id }, data: { status: 'resigned' } });
    } else if (endpoint === 'departments') {
      await prisma.department.delete({ where: { id } });
    } else if (endpoint === 'sub-departments') {
      await prisma.subDepartment.delete({ where: { id } });
    } else if (endpoint === 'tasks') {
      await prisma.task.delete({ where: { id } });
    } else if (endpoint === 'assets') {
      await prisma.asset.delete({ where: { id } });
    } else if (endpoint === 'org') {
      if (sub === 'branches') {
        await prisma.branch.delete({ where: { id } });
      } else if (sub === 'designations') {
        await prisma.designation.delete({ where: { id } });
      }
    } else if (endpoint === 'hr') {
      if (sub === 'holidays') {
        await prisma.holiday.delete({ where: { id } });
      } else if (sub === 'vacancies') {
        await prisma.vacancy.delete({ where: { id } });
      } else if (sub === 'announcements') {
        await prisma.announcement.delete({ where: { id } });
      } else if (sub === 'polls') {
        await prisma.poll.delete({ where: { id } });
      } else if (sub === 'complaints') {
        await prisma.complaint.delete({ where: { id } });
      }
    } else if (endpoint === 'finance') {
      if (sub === 'invoices') {
        await prisma.invoice.delete({ where: { id } });
      } else if (sub === 'fees') {
        await prisma.feeStructure.delete({ where: { id } });
      } else if (sub === 'payments') {
        await prisma.$transaction(async (tx) => {
          await tx.bankLedgerEntry.updateMany({
            where: { sourceType: 'payment', sourceId: id, reversedAt: null },
            data: { reversedAt: new Date(), reverseReason: 'Payment deleted (approved delete request)' },
          });
          await tx.paymentEntry.delete({ where: { id } });
        });
      }
    } else if (endpoint === 'operations') {
      if (sub === 'centers') {
        const centerId = id;
        await prisma.$transaction(async (tx) => {
          await tx.user.deleteMany({ where: { studyCenterId: centerId, role: 'center_admin' } });
          
          await tx.student.updateMany({ where: { centerId }, data: { centerId: null } });
          await tx.invoice.updateMany({ where: { centerId }, data: { centerId: null } });
          await tx.enrollment.updateMany({ where: { studyCenterId: centerId }, data: { studyCenterId: null } });
          await tx.admissionSession.updateMany({ where: { studyCenterId: centerId }, data: { studyCenterId: null } });
          
          await tx.user.updateMany({ where: { studyCenterId: centerId }, data: { studyCenterId: null } });
          
          await tx.walletTopUp.deleteMany({ where: { studyCenterId: centerId } });
          await tx.studyCenterWallet.deleteMany({ where: { studyCenterId: centerId } });
          await tx.programAllocation.deleteMany({ where: { centerId } });
          await tx.sessionRequest.deleteMany({ where: { centerId } });
          await tx.target.deleteMany({ where: { centerId } });
          await tx.studyCenter.delete({ where: { id: centerId } });
        });
      } else if (sub === 'programs') {
        await prisma.program.delete({ where: { id } });
      } else if (sub === 'universities') {
        await prisma.university.delete({ where: { id } });
      } else if (sub === 'sessions') {
        await prisma.admissionSession.delete({ where: { id } });
      }
    } else if (endpoint === 'sales') {
      if (sub === 'leads') {
        await prisma.lead.delete({ where: { id } });
      }
    } else {
      return { success: false, error: `Unknown entity type: ${endpoint}` };
    }

    return { success: true };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

export const respondToEditDeleteRequest = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { status, responseRemarks } = req.body;
  const requestId = req.params.id;
  const role = req.user.role;

  let request = await prisma.editDeleteRequest.findUnique({ where: { id: requestId } });
  if (!request) return res.status(404).json({ success: false, message: 'Request not found' }) as any;

  // Determine next status in approval chain
  let newStatus = status;
  if (status === 'approved') {
    if (request.status === 'pending_manager') {
      // Manager approved — escalate to CEO
      newStatus = 'pending_ceo';
    } else if (request.status === 'pending_ceo') {
      // CEO/Org Admin final approval
      newStatus = 'approved';
    }
    // If superadmin/org_admin/ceo/general_manager directly approves at any stage — fully approve
    if (['superadmin', 'org_admin', 'ceo', 'general_manager', 'branch_manager'].includes(role)) {
      newStatus = 'approved';
    }
  }

  request = await prisma.editDeleteRequest.update({
    where: { id: requestId },
    data: {
      status: newStatus,
      responseRemarks: responseRemarks || null,
      respondedBy: req.user.id,
      respondedAt: new Date()
    }
  });

  // Send appropriate notifications
  if (request.userId) {
    if (newStatus === 'rejected') {
      await createNotification(
        request.organizationId, request.userId, NotificationType.general,
        'Delete Request Rejected',
        `Your delete request was rejected. ${responseRemarks ? `Reason: ${responseRemarks}` : ''}`,
        '/dashboard'
      );
    } else if (newStatus === 'pending_ceo') {
      await createNotification(
        request.organizationId, request.userId, NotificationType.general,
        'Delete Request Advanced',
        `Your delete request was approved by management and is now pending final approval.`,
        '/dashboard'
      );
    } else if (newStatus === 'approved') {
      // Execute the actual deletion via Prisma (not fragile loopback fetch)
      const deleteResult = await executeApprovedDeletion(request.entityId, request.organizationId, request.entityType);

      if (deleteResult.success) {
        await createNotification(
          request.organizationId, request.userId, NotificationType.general,
          'Delete Request Approved & Executed',
          `Your delete request was approved and the record has been permanently deleted.`,
          '/dashboard'
        );
      } else {
        // Mark as approved but log the failure — record may already be deleted
        console.error(`[DeleteRequest] Deletion failed for ${request.entityId}: ${deleteResult.error}`);
        await createNotification(
          request.organizationId, request.userId, NotificationType.general,
          'Delete Request Approved',
          `Your delete request was approved. Note: ${deleteResult.error || 'Record may already have been removed.'}`,
          '/dashboard'
        );
      }
    }
  } else if (newStatus === 'approved') {
    // Execute deletion even if there is no user to notify (e.g. faculty)
    const deleteResult = await executeApprovedDeletion(request.entityId, request.organizationId, request.entityType);
    if (!deleteResult.success) {
      console.error(`[DeleteRequest] Deletion failed for ${request.entityId}: ${deleteResult.error}`);
    }
  }

  res.json({ success: true, data: request });
});

export const getEditDeleteStats = asyncHandler(async (req: AuthRequest, res: Response) => {
  const orgId = req.user.organizationId;
  const role = req.user.role;
  const orgFilter: any = (orgId && role !== 'superadmin') ? { organizationId: orgId } : {};

  const [pendingManager, pendingCeo, approved, rejected, total] = await Promise.all([
    prisma.editDeleteRequest.count({ where: { ...orgFilter, status: 'pending_manager' } }),
    prisma.editDeleteRequest.count({ where: { ...orgFilter, status: 'pending_ceo' } }),
    prisma.editDeleteRequest.count({ where: { ...orgFilter, status: 'approved' } }),
    prisma.editDeleteRequest.count({ where: { ...orgFilter, status: 'rejected' } }),
    prisma.editDeleteRequest.count({ where: orgFilter }),
  ]);
  res.json({ success: true, data: { pendingManager, pendingCeo, approved, rejected, total } });
});
