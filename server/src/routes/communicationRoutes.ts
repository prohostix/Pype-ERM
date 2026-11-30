import express from 'express';
import {
  sendBulkEmail,
  getRecipients,
  getRecipientOptions,
  getProgress,
  getCampaignLogs,
  sendBulkSms,
  sendBulkWhatsApp,
  getCommunicationLogs
} from '../controllers/communicationController.js';
import { protect } from '../middleware/auth.js';
import { emailAttachments } from '../middleware/emailAttachments.js';
import { pageAction, anyPageAction } from '../access/pageGuard.js';

const router = express.Router();

router.use(protect);

const canSendEmail = pageAction('email_notifications', 'create', ['superadmin', 'org_admin', 'ops_admin', 'sales_admin', 'sales_sub_admin', 'hr_admin', 'hr_sub_admin']);

router.post('/email', canSendEmail, emailAttachments, sendBulkEmail);
router.get('/email/recipients', canSendEmail, getRecipients('email'));
router.get('/email/options', canSendEmail, getRecipientOptions);
router.get('/email/logs', canSendEmail, getCampaignLogs('email'));
router.get('/email/campaigns/:id', canSendEmail, getProgress('email'));
router.post('/sms', pageAction('bulk_sms', 'create', ['superadmin', 'org_admin', 'ops_admin', 'sales_admin', 'sales_sub_admin', 'hr_admin', 'hr_sub_admin']), sendBulkSms);

const canSendWhatsApp = pageAction('bulk_whatsapp', 'create', ['superadmin', 'org_admin', 'ops_admin', 'sales_admin', 'sales_sub_admin', 'hr_admin', 'hr_sub_admin']);

router.post('/whatsapp', canSendWhatsApp, sendBulkWhatsApp);
router.get('/whatsapp/recipients', canSendWhatsApp, getRecipients('whatsapp'));
router.get('/whatsapp/options', canSendWhatsApp, getRecipientOptions);
router.get('/whatsapp/logs', canSendWhatsApp, getCampaignLogs('whatsapp'));
router.get('/whatsapp/campaigns/:id', canSendWhatsApp, getProgress('whatsapp'));

router.get('/logs', anyPageAction(['bulk_sms', 'bulk_whatsapp', 'email_notifications'], 'view', ['superadmin', 'org_admin', 'ops_admin', 'sales_admin', 'sales_sub_admin', 'hr_admin', 'hr_sub_admin']), getCommunicationLogs);

export default router;
