import { useState } from 'react';
import { FileText, Loader2, Mail, Paperclip, Send, X } from 'lucide-react';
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

const MAX_FILES = 5;
const MAX_TOTAL_BYTES = 5 * 1024 * 1024;
const FILE_TYPES = '.pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt';
const fileSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.ceil(bytes / 1024)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`);

export function EmailNotificationsPanel() {
  const { user } = useAuth();
  const mayCreate = mayOn(user, 'email_notifications', 'create', true);

  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [sending, setSending] = useState(false);
  const recipients = useRecipients('email', mayCreate);
  const { campaign, setCampaign, running } = useCampaign('/communications/email');
  const busy = sending || running;
  const notConfigured = recipients.configured === false;

  const addFiles = (chosen: File[]) => {
    const next = [...files, ...chosen];
    const unsupported = chosen.find(f => !FILE_TYPES.split(',').some(ext => f.name.toLowerCase().endsWith(ext)));
    if (unsupported) return toast.error(`${unsupported.name}: this file type cannot be attached`);
    if (next.length > MAX_FILES) return toast.error(`Attach at most ${MAX_FILES} files`);
    if (next.reduce((sum, f) => sum + f.size, 0) > MAX_TOTAL_BYTES) return toast.error('Attachments can be 5 MB in total at most');
    setFiles(next);
  };

  const handleSend = async () => {
    if (!(await confirmDialog({ title: 'Send email?', message: `"${subject.trim()}" will be sent to ${recipients.people}. This cannot be undone.`, confirmText: 'Send' }))) return;

    setSending(true);
    try {
      const { audience, filters, recipientIds } = recipients.payload();
      const data = new FormData();
      data.append('subject', subject);
      data.append('message', message);
      data.append('audience', audience);
      if (filters) data.append('filters', JSON.stringify(filters));
      if (recipientIds) data.append('recipientIds', JSON.stringify(recipientIds));
      files.forEach(file => data.append('attachments', file));
      const res = await api.post('/communications/email', data, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 90000 });
      setCampaign(res.data.data);
      toast.success(res.data.message);
      setSubject('');
      setMessage('');
      setFiles([]);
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
            <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">Email Notifications</h1>
            {notConfigured && <NotConfiguredBadge />}
          </div>
          <p className="text-muted-foreground text-sm mt-1.5">Send bulk emails to students and staff</p>
        </div>
        {mayCreate && (
          <Button onClick={handleSend} disabled={busy || notConfigured || recipients.stale || !subject.trim() || !message.trim() || recipients.selected === 0 || recipients.tooMany} className={sendButtonClass}>
            {busy ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Send className="w-4 h-4 mr-2" />}
            {busy ? 'Sending...' : 'Send email'}
          </Button>
        )}
      </div>

      {notConfigured && <NotConfiguredNotice service="Email (SMTP)" />}
      {campaign && <CampaignProgress campaign={campaign} onDismiss={() => setCampaign(null)} />}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Compose */}
        <div className={`${cardClass} xl:col-span-7`}>
          <CardHeading icon={Mail} title="Message" hint="Your logo and address are added automatically" />
          <div className="p-5 sm:p-6 space-y-5">
            <div className="space-y-2">
              <Label htmlFor="bulk-subject" className="text-xs font-semibold text-slate-600">Subject</Label>
              <Input id="bulk-subject" maxLength={200} placeholder="Important update about your course" className={fieldClass} value={subject} onChange={e => setSubject(e.target.value)} />
            </div>

            <div className="space-y-2">
              <Label htmlFor="bulk-message" className="text-xs font-semibold text-slate-600">Message</Label>
              <Textarea id="bulk-message" maxLength={10000} placeholder="Type your message here..." className="min-h-[280px] rounded-2xl bg-white border border-[#cbd5c8] p-4 text-sm leading-relaxed focus:border-[#54b947]" value={message} onChange={e => setMessage(e.target.value)} />
              <div className="flex items-center justify-between gap-3 flex-wrap text-xs text-muted-foreground">
                <button type="button" className="rounded-full border border-[#cfe9c9] px-3 py-1 font-medium text-[#256c1d] hover:bg-[#eaf6e6]" onClick={() => setMessage(m => `${m}{{name}}`)}>
                  + Recipient's name
                </button>
                <span className="tabular-nums">{message.length.toLocaleString()} / 10,000</span>
              </div>
            </div>

            {mayCreate && (
              <div className="space-y-2 pt-5 border-t border-slate-100">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <label className="inline-flex items-center gap-2 rounded-full border border-[#cfe9c9] px-4 py-2 text-sm font-semibold text-[#256c1d] cursor-pointer hover:bg-[#eaf6e6] focus-within:ring-2 focus-within:ring-[#54b947]">
                    <Paperclip className="w-4 h-4" />
                    Attach files
                    <input type="file" multiple accept={FILE_TYPES} className="sr-only" onChange={e => { addFiles([...(e.target.files || [])]); e.target.value = ''; }} />
                  </label>
                  <p className="text-xs text-muted-foreground">Up to {MAX_FILES} files, 5 MB in total</p>
                </div>
                {files.map((file, i) => (
                  <div key={`${file.name}-${i}`} className="flex items-center gap-3 rounded-2xl bg-[#f4f6f3] px-4 py-2.5 text-sm">
                    <FileText className="w-4 h-4 text-[#256c1d] shrink-0" />
                    <span className="flex-1 truncate">{file.name}</span>
                    <span className="text-xs text-muted-foreground">{fileSize(file.size)}</span>
                    <button type="button" aria-label={`Remove ${file.name}`} className="text-slate-400 hover:text-red-500" onClick={() => setFiles(current => current.filter((_, j) => j !== i))}>
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {mayCreate && <RecipientCard state={recipients} className="xl:col-span-5" />}
      </div>

      {mayCreate && <CampaignLogs channel="email" refreshKey={campaign ? `${campaign.id}:${campaign.sent + campaign.failed}` : ''} />}
    </div>
  );
}
