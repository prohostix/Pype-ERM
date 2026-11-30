import { renderBrandedEmailHtml } from './emailTemplate.js';
import { EmailAttachment, getOrganizationBrandInfo, sendEmail } from './emailService.js';
import { startCampaign } from './campaigns.js';

export type BulkAudience = 'students' | 'staff';
export interface BulkRecipient { name: string; email: string }
export interface BulkMessage { subject: string; message: string; audience: BulkAudience }

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export async function sendBulkMessage(organizationId: string, to: BulkRecipient, content: BulkMessage, attachments?: EmailAttachment[]): Promise<boolean> {
  const org = await getOrganizationBrandInfo(organizationId);
  const fill = (s: string) => s.replace(/\{\{\s*name\s*\}\}/g, () => to.name);
  const subject = fill(content.subject);
  const message = fill(content.message);
  const html = renderBrandedEmailHtml({
    org,
    title: escapeHtml(subject),
    recipientName: escapeHtml(to.name),
    contentHtml: escapeHtml(message).split(/\n{2,}/).map(p => `<p>${p.replace(/\n/g, '<br>')}</p>`).join(''),
    support: content.audience === 'students' ? org.studentSupport : null
  });
  return sendEmail(to.email, subject, `Dear ${to.name},\n\n${message}\n\nWarm regards,\n${org.name}`, html, organizationId, attachments);
}

export function startEmailCampaign(organizationId: string, sentBy: string, recipients: BulkRecipient[], content: BulkMessage, attachments: EmailAttachment[]) {
  return startCampaign({
    organizationId,
    channel: 'email',
    recipients,
    send: async (to) => ({ sent: await sendBulkMessage(organizationId, to, content, attachments) }),
    audit: (to, campaignId) => ({
      sentBy,
      recipient: to.email,
      recipientName: to.name,
      subject: content.subject,
      category: 'BULK_EMAIL',
      content: content.message,
      metadata: { campaignId, to: to.email, recipientName: to.name, ...content, attachmentNames: attachments.map(a => a.filename) }
    })
  });
}
