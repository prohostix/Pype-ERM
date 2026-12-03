import express, { Response, NextFunction } from 'express';
import { protect, authorize } from '../middleware/auth.js';
import { AuthRequest } from '../middleware/auth.js';
import prisma from '../lib/prisma.js';
import {
  getCollectionOverseers,
  addCollectionOverseer,
  removeCollectionOverseer,
  getCollectionMetrics,
  getCollectionFollowUps
} from '../controllers/collectionsPanelController.js';
import { getCollectionAgents } from '../controllers/collectionAgentsController.js';
import { loadAccess } from '../access/load.js';

const router = express.Router();

// Middleware to check if user is admin OR designated overseer
const checkCollectionOversightAccess = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const isAdmin = ['ceo', 'general_manager', 'superadmin', 'org_admin', 'finance_admin', 'finance_sub_admin', 'hr_admin', 'hr_sub_admin', 'sales_admin', 'sales_sub_admin', 'collections_admin', 'collections'].includes(req.user?.role || '');
  // An Org Admin's setting for this person comes first
  const managed = await prisma.branch.findFirst({ where: { branchManagerId: req.user.id }, select: { id: true } });
  const page = (await loadAccess(req.user, Boolean(managed)))?.collections;
  if (page?.view?.override === 'deny') {
    res.status(403).json({ success: false, message: 'You do not have permission to do this' });
    return;
  }
  if (isAdmin || (page?.view?.override === 'allow' && page.view.allowed)) {
    return next();
  }

  // Check if they are designated collections overseer
  const isOverseer = await prisma.collectionOverseer.findFirst({
    where: {
      userId: req.user.id,
      organizationId: req.user.organizationId
    }
  });

  if (isOverseer) {
    return next();
  }

  res.status(200).json({
    success: true, data: { currentUserOversight: { isOverseer: false } },
    message: 'Access denied: You do not have permission to oversee collections'
  });
};

router.use(protect);

// Metrics endpoint (accessible by Admins or Overseers)
router.get('/metrics', checkCollectionOversightAccess, getCollectionMetrics);
router.get('/follow-ups', checkCollectionOversightAccess, getCollectionFollowUps);
router.get('/agents', checkCollectionOversightAccess, getCollectionAgents);

// Overseer management endpoints (Restricted to organization admins)
router.route('/overseers')
  .get(authorize('ceo', 'general_manager', 'superadmin', 'org_admin', 'finance_admin', 'finance_sub_admin'), getCollectionOverseers)
  .post(authorize('ceo', 'general_manager', 'superadmin', 'org_admin', 'finance_admin', 'finance_sub_admin'), addCollectionOverseer);

router.delete('/overseers/:userId', authorize('ceo', 'general_manager', 'superadmin', 'org_admin', 'finance_admin', 'finance_sub_admin'), removeCollectionOverseer);

export default router;
