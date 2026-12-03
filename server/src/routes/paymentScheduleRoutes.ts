import express from 'express';
import {
  getPaymentSchedules,
  createPaymentSchedule,
  updatePaymentSchedule,
  deletePaymentSchedule
} from '../controllers/paymentScheduleController.js';
import { protect, authorize } from '../middleware/auth.js';
import { forOverseers } from '../access/collectionsOverseer.js';
import { pageAction, ownedBy, scheduleInBranch } from '../access/pageGuard.js';

const router = express.Router();

router.use(protect);

router.route('/')
  .get(getPaymentSchedules)
  .post(authorize('org_admin', 'superadmin', 'finance_admin', 'finance_sub_admin', 'ops_admin'), createPaymentSchedule);

router.route('/:id')
  // Collection Agents of any role may update a schedule from the Collections page
  .put(forOverseers((roles) => pageAction('collections', 'edit', roles, { inOrganization: ownedBy('paymentSchedule'), inBranch: scheduleInBranch }), ['org_admin', 'superadmin', 'finance_admin', 'finance_sub_admin', 'ops_admin', 'employee']), updatePaymentSchedule)
  .delete(authorize('org_admin', 'superadmin', 'finance_admin', 'finance_sub_admin'), deletePaymentSchedule);

export default router;
