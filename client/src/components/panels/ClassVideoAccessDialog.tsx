import { useState, useEffect, useRef } from 'react';
import { Search, Video, VideoOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ListPagination } from '@/components/ui/list-pagination';
import api from '@/lib/api';
import { toast } from 'sonner';

interface Student {
  id: string; name: string; enrollmentNo: string | null; program: { name: string } | null;
  videoBlocked: boolean; videoBlockReason: string | null; adminBlocked: boolean;
}

/** Students of an online class, with video blocking. Faculty use the class route; admins the student route. */
export function ClassVideoAccessDialog({ academicClass, asFaculty = false, onClose }: { academicClass: { id: string; name: string } | null; asFaculty?: boolean; onClose: () => void }) {
  const [students, setStudents] = useState<Student[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [version, setVersion] = useState(0);
  const [target, setTarget] = useState<Student | null>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const latest = useRef(0);
  const classId = academicClass?.id;

  useEffect(() => { setSearch(''); setQuery(''); setPage(1); setStudents([]); setTotal(0); }, [classId]);
  useEffect(() => {
    const timer = setTimeout(() => { setQuery(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [search]);
  useEffect(() => {
    if (!classId) return;
    const request = ++latest.current;
    setLoading(true);
    api.get(`/academic-classes/${classId}/students`, { params: { page, limit: pageSize, search: query || undefined } })
      .then((res) => {
        if (request !== latest.current) return;
        setStudents(res.data.data);
        setTotal(res.data.total);
      })
      .catch((err) => { if (request === latest.current) toast.error(err.response?.data?.message || 'Failed to load students'); })
      .finally(() => { if (request === latest.current) setLoading(false); });
  }, [classId, query, page, pageSize, version]);

  const save = async () => {
    if (!target || !classId) return;
    const blocked = !target.videoBlocked;
    setSaving(true);
    try {
      const url = asFaculty ? `/academic-classes/${classId}/students/${target.id}/video-block` : `/students/${target.id}/video-block`;
      await api.put(url, { blocked, reason });
      toast.success(blocked ? 'Video lectures blocked for this student' : 'Video lectures restored');
      setTarget(null);
      setVersion((v) => v + 1);
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to update video access');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Dialog open={Boolean(academicClass)} onOpenChange={(open) => { if (!open) { setTarget(null); onClose(); } }}>
        <DialogContent className="wizard-form w-[96vw] sm:max-w-2xl max-h-[92vh] overflow-y-auto rounded-[2rem] border-0 bg-white">
          <DialogTitle className="text-2xl font-semibold tracking-tight pr-6 break-words">Students: {academicClass?.name}</DialogTitle>
          <DialogDescription>Block or restore access to online class videos for each student.</DialogDescription>
          <div className="relative">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input className="pl-11 h-11 rounded-full" placeholder="Search by name, email or enrollment no..." value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
          <div className="space-y-2 min-w-0">
            {loading ? (
              <p className="p-8 text-center text-sm text-muted-foreground">Loading students...</p>
            ) : students.length === 0 ? (
              <p className="p-8 text-center text-sm text-muted-foreground">No students found for this class.</p>
            ) : students.map((st) => (
              <div key={st.id} className="flex flex-wrap items-center gap-3 px-4 py-3 rounded-2xl bg-[#f4f6f3]">
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-semibold truncate">{st.name}</p>
                  <p className="text-xs text-muted-foreground truncate">{st.enrollmentNo || 'No enrollment no'} · {st.program?.name || 'N/A'}</p>
                </div>
                {st.videoBlocked && (
                  <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-rose-50 text-rose-700" title={st.videoBlockReason || undefined}>
                    {st.adminBlocked ? 'Blocked by admin' : 'Videos blocked'}
                  </span>
                )}
                {!st.adminBlocked && (
                  <Button variant="outline" className="h-9 px-4 rounded-full text-xs font-semibold gap-1.5 bg-white" onClick={() => { setTarget(st); setReason(''); }}>
                    {st.videoBlocked ? <Video className="w-3.5 h-3.5" /> : <VideoOff className="w-3.5 h-3.5" />}
                    {st.videoBlocked ? 'Unblock' : 'Block videos'}
                  </Button>
                )}
              </div>
            ))}
          </div>
          <ListPagination total={total} page={page} pageSize={pageSize} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(target)} onOpenChange={(open) => { if (!open) setTarget(null); }}>
        <DialogContent className="wizard-form w-[96vw] sm:max-w-md rounded-[2rem] border-0 bg-white">
          <DialogTitle className="text-xl font-semibold tracking-tight">{target?.videoBlocked ? 'Restore video lectures' : 'Block video lectures'}</DialogTitle>
          <DialogDescription>{target?.name}</DialogDescription>
          <p className="text-sm text-muted-foreground">
            {target?.videoBlocked
              ? 'The student will be able to watch their online class videos again (fee rules still apply).'
              : 'The student can still sign in and see fees and profile, but every online class video is locked until unblocked.'}
          </p>
          {!target?.videoBlocked && (
            <div className="space-y-1.5">
              <p className="text-sm font-semibold">Reason <span className="font-normal text-muted-foreground">(shown to the student)</span></p>
              <Textarea rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} className="resize-none rounded-2xl" />
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" className="rounded-full h-11 px-6" onClick={() => setTarget(null)} disabled={saving}>Cancel</Button>
            <Button className={`rounded-full h-11 px-7 text-white font-semibold ${target?.videoBlocked ? 'bg-slate-900 hover:bg-slate-800' : 'bg-rose-600 hover:bg-rose-700'}`} onClick={save} disabled={saving}>
              {saving ? 'Saving...' : target?.videoBlocked ? 'Unblock Videos' : 'Block Videos'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
