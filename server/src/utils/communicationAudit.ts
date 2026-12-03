import prisma from '../lib/prisma.js';
import { comparePassword } from './authUtils.js';
import { redactLog } from './communicationSecrets.js';
import { sendBrandedFeeReceipt, sendBrandedStudentCredentials, sendEmail } from './emailService.js';
import {
  sendFeeReceiptWhatsApp,
  sendAdmissionConfirmationWhatsApp,
  sendPaymentReminderWhatsApp,
  sendLeadWelcomeWhatsApp
} from './whatsappService.js';

export interface RecordAuditParams {
  organizationId: string;
  type: 'email' | 'whatsapp' | 'sms' | 'system';
  recipient?: string;
  recipientName?: string;
  subject?: string;
  category: 'FEE_RECEIPT' | 'STUDENT_CREDENTIALS' | 'PAYMENT_REMINDER' | 'LEAD_WELCOME' | 'CUSTOM_EMAIL' | string;
  content?: string;
  status: 'sent' | 'delivered' | 'failed';
  errorMessage?: string;
  metadata?: any;
  sentBy?: string;
}

/**
 * The send functions report failure in their result instead of throwing. This turns that into an error,
 * so a message that did not go out is never recorded as sent.
 */
export function assertDelivered(result: unknown) {
  if (result === false) throw new Error('Email delivery failed. Check the SMTP settings.');
  const r = result as { success?: boolean; message?: string; data?: any } | undefined;
  if (r && (r.success === false || r.data?.status === 'error')) throw new Error(r.data?.message || r.message || 'Delivery failed');
}

/** True when a WhatsApp message was skipped because it is switched off, so there was nothing to log. */
export const isWhatsAppNotSetUp = (message?: string) =>
  /integration is disabled|No Template ID configured|API Key and Source Phone Number are required/i.test(message || '');

/**
 * Creates or logs a communication audit entry in the database
 */
export async function recordCommunicationAudit(params: RecordAuditParams) {
  try {
    return await prisma.communicationLog.create({
      data: {
        organizationId: params.organizationId,
        type: params.type,
        recipient: params.recipient || null,
        recipientName: params.recipientName || null,
        subject: params.subject || null,
        category: params.category,
        content: params.content ? params.content.slice(0, 1000) : null,
        status: params.status,
        errorMessage: params.errorMessage || null,
        metadata: params.metadata || null,
        sentBy: params.sentBy || null,
        recipientCount: 1
      }
    });
  } catch (err: any) {
    console.error('[CommunicationAudit] Notice: Failed to write communication log:', err?.message);
    return null;
  }
}

/**
 * Resends a previously logged or failed communication message
 */
export async function resendCommunication(logId: string, orgId?: string) {
  const log = await prisma.communicationLog.findUnique({
    where: { id: logId }
  });

  if (!log) {
    throw new Error('Communication log not found');
  }

  if (orgId && log.organizationId !== orgId) {
    throw new Error('Access denied: Communication log belongs to another organization');
  }

  const payload = (log.metadata as any) || {};
  const refuse = (message: string) => Object.assign(new Error(message), { statusCode: 400 });

  // These checks leave the log untouched: nothing was attempted
  if (!log.recipient && !payload.to && !payload.studentPhone) throw refuse('This entry has no recipient to send to');
  if (log.category === 'BULK_EMAIL' && payload.attachmentNames?.length) {
    throw refuse('Attachments are not kept after sending. Send the campaign again to this person.');
  }
  if (log.type === 'email' && log.category === 'STUDENT_CREDENTIALS') {
    // The password in an old log may no longer work, and only active students may receive login details
    const email = payload.email || log.recipient;
    const [student, user] = await Promise.all([
      prisma.student.findFirst({ where: { organizationId: log.organizationId, email }, select: { status: true } }),
      prisma.user.findUnique({ where: { email }, select: { password: true } })
    ]);
    const isStudent = !payload.roleTitle || payload.roleTitle === 'Student';
    if (isStudent && student?.status !== 'active') throw refuse('Login details can be sent only to an active student');
    if (!user || !payload.password || !(await comparePassword(payload.password, user.password))) {
      throw refuse('The password in this entry no longer works. Send the login from Student Portal Management.');
    }
  }

  try {
    if (log.type === 'email') {
      if (log.category === 'FEE_RECEIPT') {
        assertDelivered(await sendBrandedFeeReceipt({
          to: payload.to || log.recipient || '',
          recipientName: payload.recipientName || log.recipientName || 'Student',
          amount: payload.amount,
          receiptNo: payload.receiptNo,
          paymentDate: payload.paymentDate,
          paymentMode: payload.paymentMode,
          balanceAmount: payload.balanceAmount,
          organizationId: log.organizationId,
          paymentId: payload.paymentId,
          admissionNo: payload.admissionNo,
          programName: payload.programName
        }));
      } else if (log.category === 'BULK_EMAIL') {
        const { sendBulkMessage } = await import('./bulkEmail.js');
        if (!(await sendBulkMessage(log.organizationId, { name: payload.recipientName, email: payload.to }, payload))) {
          throw new Error('Email delivery failed');
        }
      } else if (log.category === 'STUDENT_WELCOME') {
        const { sendStudentWelcome } = await import('./welcomeEmail.js');
        if (!(await sendStudentWelcome({ ...payload, organizationId: log.organizationId }))) {
          throw new Error('Email delivery failed');
        }
      } else if (log.category === 'STUDENT_CREDENTIALS') {
        assertDelivered(await sendBrandedStudentCredentials({
          to: payload.to || log.recipient || '',
          recipientName: payload.studentName || payload.recipientName || log.recipientName || 'Student',
          email: payload.email || log.recipient || '',
          password: payload.password,
          userId: payload.userId,
          loginUrl: payload.loginUrl,
          roleTitle: payload.roleTitle,
          organizationId: log.organizationId
        }));
      } else {
        assertDelivered(await sendEmail(
          payload.to || log.recipient || '',
          payload.subject || log.subject || 'Notification',
          payload.text || log.content || '',
          payload.html || `<p>${log.content || ''}</p>`,
          log.organizationId
        ));
      }
    } else if (log.type === 'whatsapp') {
      if (log.category === 'BULK_WHATSAPP') {
        const { sendBulkWhatsAppMessage } = await import('./bulkWhatsApp.js');
        const result = await sendBulkWhatsAppMessage(log.organizationId, { name: payload.recipientName, phone: payload.studentPhone }, payload);
        if (!result.sent) throw new Error(result.error || 'WhatsApp delivery failed');
      } else if (log.category === 'FEE_RECEIPT') {
        assertDelivered(await sendFeeReceiptWhatsApp({
          studentPhone: payload.studentPhone || log.recipient || '',
          studentName: payload.studentName || payload.recipientName || log.recipientName || 'Student',
          amount: payload.amount,
          receiptNo: payload.receiptNo,
          organizationId: log.organizationId,
          paymentId: payload.paymentId
        }));
      } else if (log.category === 'STUDENT_CREDENTIALS') {
        assertDelivered(await sendAdmissionConfirmationWhatsApp({
          studentPhone: payload.studentPhone || log.recipient || '',
          studentName: payload.studentName || payload.recipientName || log.recipientName || 'Student',
          programName: payload.programName || 'Academic Program',
          admissionNo: payload.admissionNo || payload.userId || 'Enrolled',
          organizationId: log.organizationId
        }));
      } else if (log.category === 'PAYMENT_REMINDER') {
        assertDelivered(await sendPaymentReminderWhatsApp(payload));
      } else if (log.category === 'LEAD_WELCOME') {
        assertDelivered(await sendLeadWelcomeWhatsApp(payload));
      } else {
        throw new Error(`Unsupported WhatsApp category for resending: ${log.category}`);
      }
    }

    // Success update
    const updated = await prisma.communicationLog.update({
      where: { id: logId },
      data: {
        status: 'sent',
        errorMessage: null,
        retryCount: { increment: 1 },
        lastRetryAt: new Date()
      }
    });

    return { success: true, log: redactLog(updated), message: 'Message resent successfully' };
  } catch (err: any) {
    console.error(`[CommunicationAudit] Failed to resend message ${logId}:`, err?.message);
    
    // Update log with latest error
    await prisma.communicationLog.update({
      where: { id: logId },
      data: {
        // A message that once went out stays "sent"; only the latest attempt failed
        status: log.status === 'failed' ? 'failed' : log.status,
        errorMessage: err?.message || 'Resend failed',
        retryCount: { increment: 1 },
        lastRetryAt: new Date()
      }
    }).catch(() => {});

    throw err;
  }
}
