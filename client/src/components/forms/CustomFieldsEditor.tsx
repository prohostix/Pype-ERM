import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  MAX_CUSTOM_FIELDS, MAX_LABEL, customNameProblem, type CustomFieldDefinition,
} from '@/lib/customFields';

/** A field being edited. New fields have no key yet (the server makes it) and carry a temporary id. */
export type EditableCustomField = CustomFieldDefinition & { _id?: string };

const newId = () => `new_${Math.random().toString(36).slice(2, 10)}`;
const rowId = (f: EditableCustomField) => f.key || f._id || '';

/** The first thing wrong with the list, or null. Used to stop Save before anything is sent. */
export const customFieldListProblem = (fields: EditableCustomField[]): string | null => {
  for (const f of fields) {
    const bad = customNameProblem(f.label, fields.filter(o => rowId(o) !== rowId(f)));
    if (bad) return `${f.label.trim() || 'A custom field'}: ${bad}`;
    if (f.type === 'number' && f.min !== undefined && f.max !== undefined && f.min > f.max) {
      return `${f.label}: minimum can't be greater than maximum`;
    }
  }
  return null;
};

const numberOrUndefined = (v: string): number | undefined => {
  if (v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

interface Props {
  fields: EditableCustomField[];
  onChange: (fields: EditableCustomField[]) => void;
}

export function CustomFieldsEditor({ fields, onChange }: Props) {
  const update = (id: string, patch: Partial<EditableCustomField>) =>
    onChange(fields.map(f => (rowId(f) === id ? { ...f, ...patch } : f)));

  const move = (index: number, by: -1 | 1) => {
    const to = index + by;
    if (to < 0 || to >= fields.length) return;
    const next = [...fields];
    [next[index], next[to]] = [next[to], next[index]];
    onChange(next);
  };

  const add = (type: 'text' | 'number' | 'file') =>
    onChange([...fields, { key: '', _id: newId(), label: '', type, required: false, active: true, ...(type === 'text' ? { maxLength: 200 } : {}) }]);

  return (
    <div className="pt-2 border-t">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-slate-800 dark:text-slate-200">Custom Fields</h3>
          <p className="text-xs text-muted-foreground mb-3">
            Extra questions asked on this university's enrollment form. A name can't repeat a built-in field or a document
            (for example "Aadhaar Card"), or another custom field.
          </p>
        </div>
        <div className="flex gap-2 shrink-0">
          <Button type="button" size="sm" variant="outline" disabled={fields.length >= MAX_CUSTOM_FIELDS} onClick={() => add('text')}>
            <Plus className="h-3.5 w-3.5 mr-1" />Text
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={fields.length >= MAX_CUSTOM_FIELDS} onClick={() => add('number')}>
            <Plus className="h-3.5 w-3.5 mr-1" />Number
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={fields.length >= MAX_CUSTOM_FIELDS} onClick={() => add('file')}>
            <Plus className="h-3.5 w-3.5 mr-1" />File
          </Button>
        </div>
      </div>

      {fields.length === 0 && (
        <p className="text-sm text-muted-foreground rounded-xl border border-dashed p-4 text-center">No custom fields yet.</p>
      )}

      <div className="space-y-3">
        {fields.map((f, index) => {
          const id = rowId(f);
          const problem = f.label.trim() ? customNameProblem(f.label, fields.filter(o => rowId(o) !== id)) : null;
          const saved = Boolean(f.key);
          return (
            <div key={id} className={`rounded-2xl border p-3 space-y-3 ${f.active === false ? 'bg-slate-50 opacity-75' : 'bg-white dark:bg-slate-950'}`}>
              <div className="flex flex-wrap items-start gap-2">
                <div className="flex-1 min-w-[12rem]">
                  <Input
                    value={f.label}
                    maxLength={MAX_LABEL + 10}
                    placeholder="Field name, e.g. Blood Group"
                    aria-label="Custom field name"
                    aria-invalid={Boolean(problem)}
                    onChange={e => update(id, { label: e.target.value })}
                  />
                  {problem && <p className="text-xs text-red-600 mt-1">{problem}</p>}
                </div>
                <span
                  className="h-10 inline-flex items-center rounded-md bg-[#f4f6f3] px-3 text-xs font-semibold text-slate-600"
                  title={saved ? "The type of a saved field can't change" : undefined}
                >
                  {f.type === 'text' ? 'Text' : f.type === 'number' ? 'Number' : 'File'}
                </span>
                <div className="flex items-center">
                  <Button type="button" variant="ghost" size="icon" aria-label="Move up" disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp className="h-4 w-4" /></Button>
                  <Button type="button" variant="ghost" size="icon" aria-label="Move down" disabled={index === fields.length - 1} onClick={() => move(index, 1)}><ArrowDown className="h-4 w-4" /></Button>
                  <Button type="button" variant="ghost" size="icon" aria-label="Remove field" onClick={() => onChange(fields.filter(o => rowId(o) !== id))}>
                    <Trash2 className="h-4 w-4 text-red-500" />
                  </Button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
                <label className="flex items-center gap-2">
                  <input type="checkbox" className="rounded border-gray-300" checked={f.required} onChange={e => update(id, { required: e.target.checked })} />
                  Mandatory
                </label>
                <label className="flex items-center gap-2" title="Inactive fields are hidden from forms; answers already given are kept">
                  <input type="checkbox" className="rounded border-gray-300" checked={f.active !== false} onChange={e => update(id, { active: e.target.checked })} />
                  Show on form
                </label>
                {f.type === 'text' && (
                  <>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" className="rounded border-gray-300" checked={Boolean(f.multiline)} onChange={e => update(id, { multiline: e.target.checked })} />
                      Long answer
                    </label>
                    <label className="flex items-center gap-2">
                      Max length
                      <Input
                        type="number" min={1} max={1000} className="h-8 w-24"
                        value={f.maxLength ?? 200}
                        onChange={e => update(id, { maxLength: numberOrUndefined(e.target.value) })}
                      />
                    </label>
                  </>
                )}
                {f.type === 'file' && (
                  <span className="text-xs text-muted-foreground">PDF, JPG or PNG, up to 2 MB</span>
                )}
                {f.type === 'number' && (
                  <>
                    <label className="flex items-center gap-2">
                      <input type="checkbox" className="rounded border-gray-300" checked={Boolean(f.integerOnly)} onChange={e => update(id, { integerOnly: e.target.checked })} />
                      Whole numbers only
                    </label>
                    <label className="flex items-center gap-2">
                      Min
                      <Input type="number" className="h-8 w-24" value={f.min ?? ''} onChange={e => update(id, { min: numberOrUndefined(e.target.value) })} />
                    </label>
                    <label className="flex items-center gap-2">
                      Max
                      <Input type="number" className="h-8 w-24" value={f.max ?? ''} onChange={e => update(id, { max: numberOrUndefined(e.target.value) })} />
                    </label>
                    <label className="flex items-center gap-2">
                      Unit
                      <Input className="h-8 w-20" maxLength={12} placeholder="e.g. kg" value={f.unit ?? ''} onChange={e => update(id, { unit: e.target.value })} />
                    </label>
                  </>
                )}
              </div>

              <div>
                <Label className="text-xs text-muted-foreground">Help text (optional)</Label>
                <Input
                  className="h-8 mt-1" maxLength={120} placeholder="Shown under the field"
                  value={f.helpText ?? ''} onChange={e => update(id, { helpText: e.target.value })}
                />
                {f.type === 'number' && (
                  <p className="text-[11px] text-muted-foreground mt-1">For IDs and phone numbers use a Text field, since a Number drops leading zeros.</p>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
