import { sendWhatsAppTemplateMessage } from './whatsappService.js';

export interface WhatsAppContent {
  templateId: string;
  params: string[];
  media?: { type: 'document' | 'image' | 'video'; url: string; filename?: string };
}

/** Sends the approved template to one person, filling {{name}} in the variable values. */
export async function sendBulkWhatsAppMessage(organizationId: string, to: { name: string; phone: string }, content: WhatsAppContent) {
  const params = content.params.map(p => p.replace(/\{\{\s*name\s*\}\}/g, () => to.name));
  const result = await sendWhatsAppTemplateMessage(to.phone, content.templateId, params, organizationId, content.media);
  // Gupshup can answer 200 with an error body
  const sent = result.success && result.data?.status !== 'error';
  return { sent, error: sent ? undefined : result.data?.message || result.message };
}
