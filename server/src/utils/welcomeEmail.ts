import prisma from '../lib/prisma.js';
import { buildWelcomeEmail } from './emailTemplate.js';
import { getOrganizationBrandInfo, sendEmail } from './emailService.js';
import { recordCommunicationAudit } from './communicationAudit.js';

export interface WelcomeEmailData {
  to: string;
  recipientName: string;
  organizationId: string;
  programName?: string;
  admissionNo?: string;
  loginUrl?: string;
}

export async function sendStudentWelcome(data: WelcomeEmailData): Promise<boolean> {
  const org = await getOrganizationBrandInfo(data.organizationId);
  const { subject, text, html } = buildWelcomeEmail({ ...data, org });
  return sendEmail(data.to, subject, text, html, data.organizationId);
}

/**
 * Sends the welcome mail on a student's first enrollment only. A student who has already had a welcome or
 * login mail is skipped. Never throws, so it cannot hold up the login mail that follows.
 */
export async function sendStudentWelcomeOnce(data: WelcomeEmailData): Promise<void> {
  try {
    const earlier = await prisma.communicationLog.findFirst({
      where: {
        organizationId: data.organizationId,
        type: 'email',
        status: 'sent',
        recipient: data.to,
        category: { in: ['STUDENT_WELCOME', 'STUDENT_CREDENTIALS'] }
      },
      select: { id: true }
    });
    if (earlier) return;

    const sent = await sendStudentWelcome(data);
    await recordCommunicationAudit({
      organizationId: data.organizationId,
      type: 'email',
      recipient: data.to,
      recipientName: data.recipientName,
      subject: 'Student Welcome',
      category: 'STUDENT_WELCOME',
      content: `Welcome mail to ${data.recipientName}`,
      status: sent ? 'sent' : 'failed',
      errorMessage: sent ? undefined : 'Email delivery failed',
      metadata: data
    });
  } catch (err: any) {
    console.error('[WelcomeEmail] Failed to send welcome mail:', err?.message);
  }
}
