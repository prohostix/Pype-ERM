import { useState } from 'react';
import { Loader2, MessageSquare, Plus, Send, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import api from '@/lib/api';
import { confirmDialog } from '@/lib/confirm';
import { useAuth } from '@/hooks/useAuth';
import { mayOn } from '@/lib/access';
import {
  CampaignProgress, CardHeading, NotConfiguredBadge, NotConfiguredNotice, RecipientCard,
  cardClass, fieldClass, sendButtonClass, useCampaign, useRecipients,
} from './CampaignShared';
import { CampaignLogs } from './CampaignLogs';

const MAX_VARIABLES = 10;

export function BulkWhatsAppPanel() {
  const { user } = useAuth();
  const mayCreate = mayOn(user, 'bulk_whatsapp', 'create', true);

  const [templateId, setTemplateId] = useState('');
  const [templateText, setTemplateText] = useState('');
  const [params, setParams] = useState<string[]>([]);
  const [mediaType, setMediaType] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [sending, setSending] = useState(false);
  const recipients = useRecipients('whatsapp', mayCreate);
  const { campaign, setCampaign, running } = useCampaign('/communications/whatsapp');
  const busy = sending || running;
  const notConfigured = recipients.configured === false;

  const incomplete = !templateId.trim() || params.some(p => !p.trim()) || (Boolean(mediaType) && !mediaUrl.trim().startsWith('https://'));
  const preview = templateText.replace(/\{\{\s*(\d+)\s*\}\}/g, (match, n) => params[Number(n) - 1]?.replace(/\{\{\s*name\s*\}\}/g, 'Rahul Sharma') || match);

  const handleSend = async () => {
    if (!(await confirmDialog({ title: 'Send WhatsApp campaign?', message: `This template will be sent to ${recipients.people}. This cannot be undone.`, confirmText: 'Send' }))) return;

    setSending(true);
    try {
      const res = await api.post('/communications/whatsapp', {
        ...recipients.payload(),
        templateId,
        params,
        ...(mediaType ? { mediaType, mediaUrl } : {}),
      });
      setCampaign(res.data.data);
      toast.success(res.data.message);
      recipients.clearPicked();
    } catch (e: any) {
      toast.error(e.response?.data?.message || 'Failed to send');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-6 wizard-form">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="flex items-center gap-3 flex-wrap">
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">WhatsApp Campaign</h1>
            {notConfigured && <NotConfiguredBadge />}
          </div>
          <p className="text-muted-foreground text-sm mt-1.5">Send an approved WhatsApp template to students and staff</p>
        </div>
        {mayCreate && (
          <Button onClick={handleSend} disabled={busy || notConfigured || incomplete || recipients.stale || recipients.selected === 0 || recipients.tooMany} className={sendButtonClass}>
            {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Send className="w-4 h-4 mr-2" />}
            {busy ? 'Sending...' : 'Send campaign'}
          </Button>
        )}
      </div>

      {notConfigured && <NotConfiguredNotice service="WhatsApp (Gupshup)" />}
      {campaign && <CampaignProgress campaign={campaign} onDismiss={() => setCampaign(null)} />}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className={`${cardClass} xl:col-span-7`}>
          <CardHeading icon={MessageSquare} title="Template message" hint="WhatsApp only delivers templates it has approved" />
          <div className="p-5 sm:p-6 space-y-5">
            <div className="space-y-2">
              <Label htmlFor="wa-template" className="text-xs font-semibold text-slate-600">Template ID</Label>
              <Input id="wa-template" maxLength={100} placeholder="Paste the approved template ID from Gupshup" className={`${fieldClass} font-mono text-sm`} value={templateId} onChange={e => setTemplateId(e.target.value)} />
            </div>

            <div className="space-y-2">
              <Label className="text-xs font-semibold text-slate-600">Variables, in the template's order</Label>
              {params.map((value, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="w-12 shrink-0 text-xs font-mono text-muted-foreground">{`{{${i + 1}}}`}</span>
                  <Input aria-label={`Variable ${i + 1}`} maxLength={500} className={fieldClass} value={value} onChange={e => setParams(p => p.map((x, j) => (j === i ? e.target.value : x)))} />
                  <button type="button" aria-label={`Remove variable ${i + 1}`} className="text-slate-400 hover:text-red-500" onClick={() => setParams(p => p.filter((_, j) => j !== i))}>
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <button type="button" disabled={params.length >= MAX_VARIABLES} className="inline-flex items-center gap-1 rounded-full border border-[#cfe9c9] px-3 py-1 text-xs font-medium text-[#256c1d] hover:bg-[#eaf6e6] disabled:opacity-40" onClick={() => setParams(p => [...p, ''])}>
                  <Plus className="w-3.5 h-3.5" /> Add variable
                </button>
                <span className="text-xs text-muted-foreground">Type {'{{name}}'} to insert each person's name</span>
              </div>
            </div>

            <div className="space-y-2 pt-5 border-t border-slate-100">
              <Label htmlFor="wa-media-type" className="text-xs font-semibold text-slate-600">Header media (only if the template has one)</Label>
              <div className="grid gap-2 sm:grid-cols-3">
                <select id="wa-media-type" value={mediaType} onChange={e => setMediaType(e.target.value)} className={`${fieldClass} px-3 text-sm`}>
                  <option value="">No media</option>
                  <option value="image">Image</option>
                  <option value="document">Document</option>
                  <option value="video">Video</option>
                </select>
                {mediaType && <Input aria-label="Media link" placeholder="https://... public link to the file" className={`${fieldClass} sm:col-span-2`} value={mediaUrl} onChange={e => setMediaUrl(e.target.value)} />}
              </div>
            </div>

            <div className="space-y-2 pt-5 border-t border-slate-100">
              <Label htmlFor="wa-text" className="text-xs font-semibold text-slate-600">Preview (optional)</Label>
              <Textarea id="wa-text" placeholder="Paste the approved template text to preview it. This is not sent." className="min-h-[90px] rounded-2xl bg-white border border-[#cbd5c8] p-4 text-sm focus:border-[#54b947]" value={templateText} onChange={e => setTemplateText(e.target.value)} />
              {preview.trim() && (
                <div className="rounded-2xl bg-[#efeae2] p-4">
                  <div className="max-w-[85%] rounded-xl rounded-tl-none bg-white px-4 py-3 text-sm whitespace-pre-wrap break-words shadow-sm">{preview}</div>
                </div>
              )}
            </div>
          </div>
        </div>

        {mayCreate && <RecipientCard state={recipients} className="xl:col-span-5" />}
      </div>

      {mayCreate && <CampaignLogs channel="whatsapp" refreshKey={campaign ? `${campaign.id}:${campaign.sent + campaign.failed}` : ''} />}
    </div>
  );
}
