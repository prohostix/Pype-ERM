import crypto from 'crypto';
import { recordCommunicationAudit, RecordAuditParams } from './communicationAudit.js';

export const MAX_BULK_RECIPIENTS = 500;
const GAP_MS = 1500; // providers block senders who push messages too fast

export type CampaignChannel = 'email' | 'whatsapp';

export interface Campaign {
  id: string;
  organizationId: string;
  channel: CampaignChannel;
  total: number;
  sent: number;
  failed: number;
  done: boolean;
}

// Progress is kept in memory only: a server restart stops a running campaign
const campaigns = new Map<string, Campaign>();

export const getCampaign = (id: string, organizationId: string, channel: CampaignChannel) => {
  const campaign = campaigns.get(id);
  return campaign?.organizationId === organizationId && campaign.channel === channel ? campaign : null;
};

export const hasRunningCampaign = (organizationId: string, channel: CampaignChannel) =>
  [...campaigns.values()].some(c => c.organizationId === organizationId && c.channel === channel && !c.done);

/** Sends one message at a time in the background and returns at once. Each result goes to the communication log. */
export function startCampaign<T>(options: {
  organizationId: string;
  channel: CampaignChannel;
  recipients: T[];
  send: (to: T) => Promise<{ sent: boolean; error?: string }>;
  audit: (to: T, campaignId: string) => Omit<RecordAuditParams, 'organizationId' | 'type' | 'status' | 'errorMessage'>;
}): Campaign {
  const { organizationId, channel, recipients, send, audit } = options;
  const campaign: Campaign = { id: crypto.randomUUID(), organizationId, channel, total: recipients.length, sent: 0, failed: 0, done: false };
  campaigns.set(campaign.id, campaign);

  void (async () => {
    for (const [index, to] of recipients.entries()) {
      const result = await send(to).catch((err: any) => ({ sent: false, error: err?.message as string | undefined }));
      if (result.sent) campaign.sent++;
      else campaign.failed++;
      await recordCommunicationAudit({
        ...audit(to, campaign.id),
        organizationId,
        type: channel,
        status: result.sent ? 'sent' : 'failed',
        errorMessage: result.sent ? undefined : result.error || 'Delivery failed'
      });
      if (index < recipients.length - 1) await new Promise(resolve => setTimeout(resolve, GAP_MS));
    }
    campaign.done = true;
    setTimeout(() => campaigns.delete(campaign.id), 60 * 60 * 1000).unref();
  })().catch(err => {
    campaign.done = true;
    console.error('[Campaign] Stopped:', err?.message);
  });

  return campaign;
}
