import { useState } from 'react';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

export interface HeadOption { id: string; name: string; parentId: string | null; isActive: boolean; parent: { name: string } | null }

interface Props {
  heads: HeadOption[];
  value: string;
  onChange: (id: string) => void;
}

/**
 * Two steps: pick a category, then one of the heads under it.
 * A category with no heads under it is used as the head itself.
 */
export function IncomeHeadPicker({ heads, value, onChange }: Props) {
  const saved = heads.find((h) => h.id === value);
  const [categoryId, setCategoryId] = useState(saved ? saved.parentId ?? saved.id : '');

  const categories = heads.filter((h) => !h.parentId && (h.isActive || h.id === categoryId)).sort((a, b) => a.name.localeCompare(b.name));
  const children = heads.filter((h) => h.parentId === categoryId && (h.isActive || h.id === value)).sort((a, b) => a.name.localeCompare(b.name));
  const category = heads.find((h) => h.id === categoryId);
  const noHeadsUnder = !!category && children.length === 0;

  const pickCategory = (id: string) => {
    setCategoryId(id);
    // Nothing under it: the category is the head. Otherwise wait for a head to be picked.
    onChange(heads.some((h) => h.parentId === id) ? '' : id);
  };

  return (
    <>
      <div>
        <Label>Category</Label>
        <Select value={categoryId || undefined} onValueChange={pickCategory}>
          <SelectTrigger><SelectValue placeholder={categories.length ? 'Choose a category' : 'No categories yet'} /></SelectTrigger>
          <SelectContent className="max-h-72">
            {categories.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}{c.isActive ? '' : ' (off)'}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <div>
        <Label>Head</Label>
        <Select value={noHeadsUnder ? undefined : value || undefined} onValueChange={onChange} disabled={!category || noHeadsUnder}>
          <SelectTrigger><SelectValue placeholder={!category ? 'Choose a category first' : noHeadsUnder ? 'No heads under this category' : 'Choose a head'} /></SelectTrigger>
          <SelectContent className="max-h-72">
            {children.map((h) => <SelectItem key={h.id} value={h.id}>{h.name}{h.isActive ? '' : ' (off)'}</SelectItem>)}
          </SelectContent>
        </Select>
        {noHeadsUnder && <p className="text-[11px] text-muted-foreground mt-1">This income is filed under {category!.name} itself.</p>}
      </div>
    </>
  );
}
