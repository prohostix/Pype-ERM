import { Response } from 'express';
import { AuthRequest } from '../middleware/auth.js';
import { UserRole } from '../generated/client/index.js';
import { PageRequest } from '../access/pageGuard.js';
import { studentBranchWhere } from '../access/studentRules.js';
import { getScopedBranchId } from '../utils/branchScope.js';
import { applyStudentScope } from './studentController.js';
import { BulkAudience, startEmailCampaign } from '../utils/bulkEmail.js';
import { CampaignChannel, MAX_BULK_RECIPIENTS, getCampaign, hasRunningCampaign, startCampaign } from '../utils/campaigns.js';
import { redactLog } from '../utils/communicationSecrets.js';
import { WhatsAppContent, sendBulkWhatsAppMessage } from '../utils/bulkWhatsApp.js';
import prisma from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const logCommunication = async (
  organizationId: string,
  userId: string,
  type: string,
  recipientCount: number,
  content: string
) => {
  return await prisma.communicationLog.create({
    data: {
      organizationId,
      sentBy: userId,
      type,
      recipientCount,
      content,
      status: 'sent',
    }
  });
};

const STAFF_ROLES = Object.values(UserRole).filter(
  role => !['student', 'superadmin', 'center_admin', 'study_abroad_admin', 'university_admin'].includes(role)
);

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** Students the sender is allowed to see, narrowed by the chosen filters. */
const studentWhere = async (req: PageRequest, filters: any) => {
  const scope: any = { organizationId: req.user.organizationId };
  await applyStudentScope({ user: req.user, query: {} }, scope);

  const and: any[] = [scope];
  if (req.ownBranchOnly) and.push(studentBranchWhere(req.user.branchId));
  const universityId = text(filters.universityId);
  // Some students carry the university only through their program
  if (universityId) and.push({ OR: [{ universityId }, { universityId: null, program: { universityId } }] });
  if (text(filters.programId)) and.push({ programId: text(filters.programId) });
  if (text(filters.branchId)) and.push({ branchId: text(filters.branchId) });
  if (text(filters.status)) and.push({ status: text(filters.status) });
  const search = text(filters.search);
  if (search) and.push({ OR: [{ name: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } }] });
  return { AND: and };
};

const staffWhere = (req: PageRequest, filters: any) => {
  const and: any[] = [{ organizationId: req.user.organizationId, status: 'active' as const }];
  const role = STAFF_ROLES.find(r => r === filters.role);
  and.push({ role: role ? role : { in: STAFF_ROLES } });
  if (req.ownBranchOnly) and.push({ branchId: req.user.branchId || 'no-branch' }); // no branch, no recipients
  const branchId = getScopedBranchId({ user: req.user, query: { branchId: text(filters.branchId) }, body: {} } as any);
  if (branchId) and.push({ branchId });
  const search = text(filters.search);
  if (search) and.push({ OR: [{ name: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } }] });
  return { AND: and };
};

const findRecipients = async (req: PageRequest, channel: CampaignChannel, audience: BulkAudience, filters: any, page: { skip?: number; take: number }, ids?: string[]) => {
  const select = { id: true, name: true, email: channel === 'email', phone: channel === 'whatsapp' };
  const orderBy = [{ name: 'asc' as const }, { id: 'asc' as const }];
  const picked = ids ? { id: { in: ids } } : {};
  if (audience === 'staff') {
    const where = { ...staffWhere(req, filters), ...picked };
    return Promise.all([prisma.user.findMany({ where, select, orderBy, ...page }), prisma.user.count({ where })]);
  }
  const where = { ...(await studentWhere(req, filters)), ...picked };
  return Promise.all([prisma.student.findMany({ where, select, orderBy, ...page }), prisma.student.count({ where })]);
};

const isAudience = (value: unknown): value is BulkAudience => value === 'students' || value === 'staff';

export const getRecipients = (channel: CampaignChannel) => asyncHandler(async (req: PageRequest, res: Response) => {
  const audience: BulkAudience = isAudience(req.query.audience) ? req.query.audience : 'students';
  const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
  const limit = Math.max(1, Math.min(100, parseInt(req.query.limit as string, 10) || 10));
  const [data, total] = await findRecipients(req, channel, audience, req.query, { skip: (page - 1) * limit, take: limit });
  res.status(200).json({ success: true, data, total, page, limit });
});

/** Whether each channel can actually send. Mirrors what sendEmail and the Gupshup service require. */
const channelSetup = async (organizationId: string): Promise<Record<CampaignChannel, boolean>> => {
  const org = await prisma.organization.findUnique({ where: { id: organizationId }, select: { metadata: true } });
  const comm = (org?.metadata as any)?.communicationSettings;
  const smtp = comm?.smtp;
  const wa = comm?.whatsapp;
  return {
    email: Boolean((smtp?.enabled && smtp.host && smtp.user && smtp.pass) || (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS)),
    whatsapp: Boolean(wa?.enabled && wa.apiKey && wa.sourceNumber)
  };
};

export const getRecipientOptions = asyncHandler(async (req: PageRequest, res: Response) => {
  const organizationId = req.user.organizationId;
  const [universities, programs, branches, statuses, configured] = await Promise.all([
    prisma.university.findMany({ where: { organizationId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.program.findMany({ where: { organizationId }, select: { id: true, name: true, universityId: true }, orderBy: { name: 'asc' } }),
    prisma.branch.findMany({ where: { organizationId }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    prisma.student.groupBy({ by: ['status'], where: await studentWhere(req, {}), orderBy: { status: 'asc' } }),
    channelSetup(organizationId)
  ]);
  res.status(200).json({
    success: true,
    data: { universities, programs, branches, statuses: statuses.map(s => s.status), roles: STAFF_ROLES, maxRecipients: MAX_BULK_RECIPIENTS, configured }
  });
});

export const sendBulkEmail = asyncHandler(async (req: PageRequest, res: Response) => {
  const { audience } = req.body || {};
  // With attachments the form is multipart, where filters and ids arrive as JSON strings
  const json = (value: unknown) => {
    if (typeof value !== 'string') return value;
    try { return JSON.parse(value); } catch { return null; }
  };
  const filters: any = json(req.body?.filters) || {};
  const recipientIds: any = json(req.body?.recipientIds);
  const attachments = ((req.files as Express.Multer.File[]) || []).map(file => ({
    filename: Buffer.from(file.originalname, 'latin1').toString('utf8'), // multer reads names as latin1
    content: file.buffer,
    contentType: file.mimetype
  }));
  const subject = text(req.body?.subject);
  const message = text(req.body?.message);
  const fail = (status: number, msg: string) => res.status(status).json({ success: false, message: msg });

  if (!isAudience(audience)) return fail(400, 'Choose students or staff');
  if (!subject || !message) return fail(400, 'Enter a subject and a message');
  if (subject.length > 200 || message.length > 10000) return fail(400, 'The subject or message is too long');
  if (recipientIds !== undefined && (!Array.isArray(recipientIds) || recipientIds.length === 0 || !recipientIds.every(id => typeof id === 'string'))) {
    return fail(400, 'Select at least one recipient');
  }

  const organizationId = req.user.organizationId;
  if (!(await channelSetup(organizationId)).email) return fail(400, 'Email is not set up. Configure and enable SMTP first.');
  if (hasRunningCampaign(organizationId, 'email')) return fail(409, 'A campaign is still sending. Wait for it to finish.');

  // Resolved here, through the same access rules as the list, so ids cannot reach anyone out of scope.
  // Picked people are taken by id whatever the filters on screen now say.
  const [matches, total] = await findRecipients(req, 'email', audience, recipientIds ? {} : filters, { take: MAX_BULK_RECIPIENTS }, recipientIds);
  if (total > MAX_BULK_RECIPIENTS) return fail(400, `One campaign can go to at most ${MAX_BULK_RECIPIENTS} people. Narrow the filters.`);

  const unique = new Map<string, { name: string; email: string }>();
  for (const { name, email } of matches) {
    const address = email?.trim().toLowerCase();
    if (address && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) unique.set(address, { name, email: address });
  }
  if (unique.size === 0) return fail(400, 'No recipients with a valid email address');

  const campaign = startEmailCampaign(organizationId, req.user.id, [...unique.values()], { subject, message, audience }, attachments);
  res.status(202).json({ success: true, data: campaign, message: `Sending to ${campaign.total} recipients` });
});

export const getProgress = (channel: CampaignChannel) => asyncHandler(async (req: PageRequest, res: Response) => {
  const campaign = getCampaign(req.params.id, req.user.organizationId, channel);
  if (!campaign) return res.status(404).json({ success: false, message: 'Campaign not found' });
  res.status(200).json({ success: true, data: campaign });
});

export const sendBulkSms = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { message, recipientCount, filters } = req.body;
  
  // TODO: In the future, integrate with Twilio or similar SMS provider here
  
  const log = await logCommunication(
    req.user.organizationId!,
    req.user.id,
    'sms',
    recipientCount || 0,
    JSON.stringify({ message, filters })
  );

  res.status(200).json({ success: true, data: log, message: 'SMS campaign started successfully' });
});

export const sendBulkWhatsApp = asyncHandler(async (req: PageRequest, res: Response) => {
  const { audience, filters = {}, recipientIds, params = [], mediaType } = req.body || {};
  const templateId = text(req.body?.templateId);
  const mediaUrl = text(req.body?.mediaUrl);
  const fail = (status: number, msg: string) => res.status(status).json({ success: false, message: msg });

  if (!isAudience(audience)) return fail(400, 'Choose students or staff');
  if (!templateId || templateId.length > 100) return fail(400, 'Enter the approved template ID');
  if (!Array.isArray(params) || params.length > 10 || !params.every(p => typeof p === 'string' && p.trim() && p.length <= 500)) {
    return fail(400, 'Fill in every template variable (at most 10)');
  }
  if (mediaUrl && (!/^https:\/\/\S+$/.test(mediaUrl) || !['image', 'document', 'video'].includes(mediaType))) {
    return fail(400, 'The media link must start with https:// and have a type');
  }
  if (recipientIds !== undefined && (!Array.isArray(recipientIds) || recipientIds.length === 0 || !recipientIds.every(id => typeof id === 'string'))) {
    return fail(400, 'Select at least one recipient');
  }

  const organizationId = req.user.organizationId;
  if (!(await channelSetup(organizationId)).whatsapp) return fail(400, 'WhatsApp is not set up. Configure and enable Gupshup first.');
  if (hasRunningCampaign(organizationId, 'whatsapp')) return fail(409, 'A campaign is still sending. Wait for it to finish.');

  const [matches, total] = await findRecipients(req, 'whatsapp', audience, recipientIds ? {} : filters, { take: MAX_BULK_RECIPIENTS }, recipientIds);
  if (total > MAX_BULK_RECIPIENTS) return fail(400, `One campaign can go to at most ${MAX_BULK_RECIPIENTS} people. Narrow the filters.`);

  const unique = new Map<string, { name: string; phone: string }>();
  for (const { name, phone } of matches as { name: string; phone: string | null }[]) {
    const digits = (phone || '').replace(/[^0-9]/g, '');
    if (digits.length >= 10 && digits.length <= 15) unique.set(digits.length === 10 ? `91${digits}` : digits, { name, phone: phone! });
  }
  if (unique.size === 0) return fail(400, 'No recipients with a valid phone number');

  const content: WhatsAppContent = {
    templateId,
    params: params.map((p: string) => p.trim()),
    ...(mediaUrl ? { media: { type: mediaType, url: mediaUrl, ...(mediaType === 'document' ? { filename: mediaUrl.split('/').pop()?.split('?')[0] || 'document' } : {}) } } : {})
  };
  const campaign = startCampaign({
    organizationId,
    channel: 'whatsapp',
    recipients: [...unique.values()],
    send: to => sendBulkWhatsAppMessage(organizationId, to, content),
    audit: (to, campaignId) => ({
      sentBy: req.user.id,
      recipient: to.phone,
      recipientName: to.name,
      subject: 'WhatsApp campaign',
      category: 'BULK_WHATSAPP',
      content: `Template ${templateId}: ${content.params.join(' | ')}`,
      metadata: { campaignId, studentPhone: to.phone, recipientName: to.name, ...content }
    })
  });
  res.status(202).json({ success: true, data: campaign, message: `Sending to ${campaign.total} recipients` });
});

/** Campaign messages of one channel, one row per recipient. Only admins see what other people sent. */
export const getCampaignLogs = (channel: CampaignChannel) => asyncHandler(async (req: PageRequest, res: Response) => {
  const page = Math.max(1, parseInt(req.query.page as string, 10) || 1);
  const limit = Math.max(1, Math.min(100, parseInt(req.query.limit as string, 10) || 10));

  const where: any = {
    organizationId: req.user.organizationId,
    type: channel,
    category: channel === 'email' ? 'BULK_EMAIL' : 'BULK_WHATSAPP'
  };
  if (!['superadmin', 'org_admin'].includes(req.user.role) || req.ownBranchOnly) where.sentBy = req.user.id;
  if (req.query.status === 'sent' || req.query.status === 'failed') where.status = req.query.status;
  const search = text(req.query.search);
  if (search) {
    where.OR = ['recipient', 'recipientName', 'subject', 'content'].map(field => ({ [field]: { contains: search, mode: 'insensitive' } }));
  }

  const [data, total] = await Promise.all([
    prisma.communicationLog.findMany({
      where,
      select: {
        id: true, createdAt: true, recipient: true, recipientName: true, subject: true, content: true,
        status: true, errorMessage: true, sender: { select: { name: true } }
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * limit,
      take: limit
    }),
    prisma.communicationLog.count({ where })
  ]);
  res.status(200).json({ success: true, data: data.map(redactLog), total, page, limit });
});

export const getCommunicationLogs = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { type } = req.query;
  const where: any = { organizationId: req.user.organizationId };
  if (type) where.type = type as string;

  const logs = await prisma.communicationLog.findMany({
    where,
    include: {
      sender: { select: { id: true, name: true } }
    },
    orderBy: { createdAt: 'desc' }
  });

  res.status(200).json({ success: true, data: logs.map(redactLog) });
});
