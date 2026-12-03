import api from '@/lib/api';
import type { CustomFieldType } from '@/lib/customFields';

/** A saved custom answer for read-only screens: files become a link, everything else is plain text */
export function customAnswerValue(row: { value: string; type: CustomFieldType }): any {
  if (row.type !== 'file') return row.value;
  const name = decodeURIComponent(row.value.split('/').pop() || 'file');
  return (
    <a href={api.getFileUrl(row.value)} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">
      View file ({name.split('.').pop()?.toUpperCase()})
    </a>
  );
}
