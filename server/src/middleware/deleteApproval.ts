import { Request, Response, NextFunction } from 'express';
import { prisma } from '../config/database.js';

export const processDeleteRequest = async (req: Request, res: Response, next: NextFunction, originalFn: any) => {
  try {
    const authReq = req as any;
    
    // Ignore if not a DELETE request or if it's already bypassing
    if (req.method !== 'DELETE' || req.headers['x-bypass-delete-approval'] === 'true' || !authReq.user) {
      return Promise.resolve(originalFn(req, res, next)).catch(next);
    }
    
    // Ignore specific routes that shouldn't require approval (e.g. auth logout if it was a delete)
    if (req.originalUrl.includes('/edit-delete-requests')) {
      return Promise.resolve(originalFn(req, res, next)).catch(next);
    }

    // Super admin deleting a generated bill (/organizations/:id/bills/:billId) needs no approval or reason.
    if (authReq.user.role === 'superadmin' && /\/organizations\/[^/]+\/bills\/[^/?]+/.test(req.originalUrl)) {
      return Promise.resolve(originalFn(req, res, next)).catch(next);
    }

    const reason = req.headers['x-delete-reason'] as string || req.body?.reason;
    if (!reason) {
      return res.status(400).json({ success: false, message: 'Delete reason is mandatory for all deletion requests.' });
    }

    const role = authReq.user.role;
    
    // If CEO, just process immediately (or they also need a request?)
    // "all delete process must have department mangers approval and ceo approval" 
    // If CEO is doing it, bypass since they are CEO.
    if (role === 'ceo') {
       return Promise.resolve(originalFn(req, res, next)).catch(next);
    }

    // Otherwise, create request
    let status = 'pending_manager';
    // If they are a department manager or org_admin/superadmin or faculty, route to CEO.
    const managerRoles = ['org_admin', 'hr_admin', 'hr_sub_admin', 'operations_admin', 'finance_admin', 'finance_sub_admin', 'sales_admin', 'sales_sub_admin', 'superadmin'];
    if (managerRoles.includes(role) || role === 'faculty') {
      status = 'pending_ceo';
    }

    let entityType = 'api_delete';
    if (req.originalUrl.includes('/faculty-portal/modules/')) entityType = 'class_module';
    else if (req.originalUrl.includes('/faculty-portal/submodules/')) entityType = 'class_submodule';
    else if (req.originalUrl.includes('/faculty-portal/lessons/') && req.originalUrl.includes('/assessment')) entityType = 'lesson_assessment';
    else if (req.originalUrl.includes('/faculty-portal/lessons/')) entityType = 'module_lesson';
    else if (req.originalUrl.includes('/faculty-portal/materials/')) entityType = 'class_material';

    const requestData: any = {
      organization: { connect: { id: authReq.user.organizationId } },
      entityType: entityType,
      entityId: req.originalUrl,
      requestType: 'delete',
      reason: reason,
      status: status
    };

    if (role === 'faculty') {
      requestData.faculty = { connect: { id: authReq.user.id } };
    } else {
      requestData.user = { connect: { id: authReq.user.id } };
    }

    const request = await prisma.editDeleteRequest.create({
      data: requestData
    });

    return res.status(202).json({ 
      success: true, 
      message: 'Delete request submitted for approval',
      isDeleteRequest: true,
      data: request
    });
  } catch (error) {
    next(error);
  }
};
