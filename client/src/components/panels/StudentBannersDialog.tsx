import { useCallback, useEffect, useRef, useState } from 'react';
import { ImageIcon, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ListPagination } from '@/components/ui/list-pagination';
import api from '@/lib/api';
import { confirmDialog } from '@/lib/confirm';

interface Banner {
  id: string; title: string; imageUrl: string; academicCenterIds: string[];
  startDate: string | null; endDate: string | null; isActive: boolean;
}
interface Props {
  centers: { id: string; name: string }[];
  mayCreate: boolean; mayEdit: boolean; mayDelete: boolean;
}

const EMPTY = { title: '', linkUrl: '', academicCenterId: '', startDate: '', endDate: '' };

export function StudentBannersDialog({ centers, mayCreate, mayEdit, mayDelete }: Props) {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Banner[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(5);
  const [form, setForm] = useState(EMPTY);
  const [image, setImage] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latest.current;
    try {
      const res = await api.get('/academic-centers/banners', { params: { page, limit } });
      if (request !== latest.current) return;
      // The last row of a page was deleted
      if (!res.data.data.length && page > 1) { setPage(page - 1); return; }
      setRows(res.data.data);
      setTotal(res.data.total);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Could not load banners');
    }
  }, [page, limit]);

  useEffect(() => { if (open) load(); }, [open, load]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      toast.success(done);
      await load();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Something went wrong');
    }
  };

  const upload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!image) { toast.error('Please choose a banner image'); return; }
    const body = new FormData();
    Object.entries(form).forEach(([key, value]) => body.append(key, value));
    body.append('image', image);
    setSaving(true);
    try {
      await api.post('/academic-centers/banners', body, { headers: { 'Content-Type': 'multipart/form-data' } });
      toast.success('Banner uploaded');
      setForm(EMPTY);
      setImage(null);
      if (fileInput.current) fileInput.current.value = '';
      if (page === 1) await load(); else setPage(1);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Could not upload the banner');
    } finally {
      setSaving(false);
    }
  };

  const set = (key: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm(f => ({ ...f, [key]: e.target.value }));
  const centerName = (ids: string[]) => ids.length ? ids.map(id => centers.find(c => c.id === id)?.name || 'Removed center').join(', ') : 'All students';

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="outline" className="h-11 px-5 rounded-full bg-white border-slate-200 text-sm font-medium gap-2 shadow-sm hover:bg-slate-50">
          <ImageIcon className="w-4 h-4 text-[#256c1d]" />Student Banners
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>Student Banners</DialogTitle></DialogHeader>

        {mayCreate && (
          <form onSubmit={upload} className="grid sm:grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label>Title</Label><Input required maxLength={120} value={form.title} onChange={set('title')} /></div>
            <div className="space-y-1.5">
              <Label>Image (wide, 3:1, up to 5 MB)</Label>
              <Input ref={fileInput} type="file" accept=".jpg,.jpeg,.png,.webp" onChange={e => setImage(e.target.files?.[0] || null)} />
            </div>
            <div className="space-y-1.5">
              <Label>Show to</Label>
              <select value={form.academicCenterId} onChange={set('academicCenterId')} className="w-full h-10 rounded-md border border-input bg-background px-3 text-sm">
                <option value="">All students</option>
                {centers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div className="space-y-1.5"><Label>Link (optional)</Label><Input type="url" placeholder="https://" value={form.linkUrl} onChange={set('linkUrl')} /></div>
            <div className="space-y-1.5"><Label>Start date (optional)</Label><Input type="date" value={form.startDate} onChange={set('startDate')} /></div>
            <div className="space-y-1.5"><Label>End date (optional)</Label><Input type="date" min={form.startDate} value={form.endDate} onChange={set('endDate')} /></div>
            <Button type="submit" disabled={saving} className="sm:col-span-2">{saving ? 'Uploading...' : 'Upload banner'}</Button>
          </form>
        )}

        <div className="space-y-2">
          {!rows.length && <p className="text-sm text-muted-foreground text-center py-4">No banners yet.</p>}
          {rows.map(b => (
            <div key={b.id} className="flex items-center gap-3 rounded-xl border border-slate-200 p-2">
              <img src={api.getFileUrl(b.imageUrl)} alt="" className="w-24 aspect-[3/1] object-cover rounded-md shrink-0" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium truncate">{b.title}</p>
                <p className="text-xs text-muted-foreground truncate">
                  {centerName(b.academicCenterIds)}
                  {b.startDate && ` · from ${b.startDate}`}{b.endDate && ` · until ${b.endDate}`}
                </p>
              </div>
              <Switch aria-label={`Show ${b.title}`} checked={b.isActive} disabled={!mayEdit}
                onCheckedChange={isActive => run(() => api.put(`/academic-centers/banners/${b.id}`, { isActive }), isActive ? 'Banner shown' : 'Banner hidden')} />
              {mayDelete && (
                <Button variant="ghost" size="icon" aria-label={`Delete ${b.title}`}
                  onClick={async () => {
                    if (await confirmDialog({ title: 'Delete banner?', message: `"${b.title}" will be removed from the student portal.`, confirmText: 'Delete' })) run(() => api.delete(`/academic-centers/banners/${b.id}`), 'Banner deleted');
                  }}>
                  <Trash2 className="w-4 h-4 text-rose-600" />
                </Button>
              )}
            </div>
          ))}
        </div>
        <ListPagination total={total} page={page} pageSize={limit} onPageChange={setPage} onPageSizeChange={size => { setLimit(size); setPage(1); }} />
      </DialogContent>
    </Dialog>
  );
}
