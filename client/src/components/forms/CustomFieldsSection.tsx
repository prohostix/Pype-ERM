import { useState } from 'react';
import { Trash2, UploadCloud } from 'lucide-react';
import api from '@/lib/api';
import { uploadFormFile } from '@/lib/uploadFile';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { customAnswerProblems, type CustomAnswers, type CustomFieldDefinition } from '@/lib/customFields';

interface Props {
  defs: CustomFieldDefinition[];
  answers: CustomAnswers;
  onChange: (answers: CustomAnswers) => void;
  /** Show the problems of fields nobody has touched yet (after a failed submit) */
  showErrors?: boolean;
  /** Sends a chosen file and returns its stored path. Defaults to the signed-in upload; the public page passes its own. */
  upload?: (file: File) => Promise<string>;
  /** Turns a stored path into a link. Defaults to the API's file URL. */
  fileUrl?: (path: string) => string;
}

/** The university's custom questions. Renders as grid cells inside the enrollment form's step grid. */
export function CustomFieldsSection({ defs, answers, onChange, showErrors, upload = f => uploadFormFile(f), fileUrl = p => api.getFileUrl(p) }: Props) {
  const [uploading, setUploading] = useState<Record<string, boolean>>({});
  const [uploadError, setUploadError] = useState<Record<string, string>>({});
  const active = defs.filter(d => d.active !== false);
  if (active.length === 0) return null;
  const problems = customAnswerProblems(active, answers);
  const set = (key: string, value: string) => onChange({ ...answers, [key]: value });

  const pick = async (key: string, file: File | undefined) => {
    if (!file) return;
    setUploadError(e => ({ ...e, [key]: '' }));
    setUploading(u => ({ ...u, [key]: true }));
    try {
      set(key, await upload(file));
    } catch (err: any) {
      setUploadError(e => ({ ...e, [key]: err?.message || 'Upload failed. Please try again.' }));
    } finally {
      setUploading(u => ({ ...u, [key]: false }));
    }
  };

  return (
    <>
      <div className="col-span-1 sm:col-span-2 lg:col-span-3 mt-4 mb-2">
        <h4 className="text-sm font-bold text-muted-foreground uppercase tracking-wider">Additional Details</h4>
      </div>
      {active.map(d => {
        const value = answers[d.key] ?? '';
        const error = uploadError[d.key] || ((showErrors || value !== '') ? problems[d.key] : undefined);
        const id = `custom-${d.key}`;
        const wide = d.type === 'text' && d.multiline;
        return (
          <div key={d.key} className={`space-y-2 ${wide ? 'sm:col-span-2 lg:col-span-3' : ''}`}>
            <Label htmlFor={id} className="font-semibold text-sm">
              {d.label}{d.unit ? ` (${d.unit})` : ''}{d.required ? ' *' : ''}
            </Label>
            {d.type === 'file' ? (
              value ? (
                <div className="flex items-center gap-3 rounded-md border px-3 h-12">
                  <a href={fileUrl(value)} target="_blank" rel="noopener noreferrer" className="flex-1 truncate text-sm text-primary underline underline-offset-2">
                    {decodeURIComponent(value.split('/').pop() || 'Uploaded file')}
                  </a>
                  <button type="button" aria-label={`Remove ${d.label}`} className="text-red-500" onClick={() => set(d.key, '')}>
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ) : (
                <label htmlFor={id} className={`flex items-center gap-2 rounded-md border border-dashed px-3 h-12 text-sm text-muted-foreground cursor-pointer hover:border-primary ${uploading[d.key] ? 'opacity-60 pointer-events-none' : ''}`}>
                  <UploadCloud className="h-4 w-4" />
                  {uploading[d.key] ? 'Uploading…' : 'Choose a PDF, JPG or PNG (max 2 MB)'}
                  <input
                    id={id} type="file" className="sr-only" accept=".pdf,.jpg,.jpeg,.png"
                    onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; pick(d.key, f); }}
                  />
                </label>
              )
            ) : d.type === 'text' && d.multiline ? (
              <Textarea id={id} rows={3} maxLength={d.maxLength || 200} value={value} aria-invalid={Boolean(error)} onChange={e => set(d.key, e.target.value)} />
            ) : d.type === 'text' ? (
              <Input id={id} className="h-12" maxLength={d.maxLength || 200} value={value} aria-invalid={Boolean(error)} onChange={e => set(d.key, e.target.value)} />
            ) : (
              <Input
                id={id} className="h-12" type="number" inputMode={d.integerOnly ? 'numeric' : 'decimal'}
                min={d.min} max={d.max} step={d.integerOnly ? 1 : 'any'}
                value={value} aria-invalid={Boolean(error)}
                onKeyDown={e => { if (['e', 'E', '+'].includes(e.key)) e.preventDefault(); }}
                onChange={e => set(d.key, e.target.value)}
              />
            )}
            {d.helpText && !error && <p className="text-xs text-muted-foreground">{d.helpText}</p>}
            {error && <p className="text-xs text-red-600">{error}</p>}
          </div>
        );
      })}
    </>
  );
}
