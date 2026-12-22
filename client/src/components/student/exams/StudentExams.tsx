import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { ListPagination } from '@/components/ui/list-pagination';
import api from '@/lib/api';
import { ListBody, card, outlineButton, primaryButton, row, showError, usePagedList } from '@/components/panels/exams/shared';
import { ExamRunner, type Sitting } from './ExamRunner';
import { StudentResults } from './StudentResults';

interface Paper {
  id: string; startsAt: string; durationMinutes: number; maxMarks: number; examTitle: string;
  subject: { name: string; code: string }; state: 'upcoming' | 'open' | 'closed' | 'submitted'; started: boolean;
}

const STATE = { upcoming: 'Upcoming', open: 'Open now', closed: 'Missed', submitted: 'Submitted' };

export function StudentExams() {
  const list = usePagedList<Paper>('/student-portal/exams');
  const [sitting, setSitting] = useState<{ paperId: string; data: Sitting } | null>(null);
  const [starting, setStarting] = useState<string | null>(null);
  const open: Paper[] = list.extra.open || [];
  const { reload } = list;

  // A Start button appears at the start time without the student reloading
  useEffect(() => {
    if (sitting) return;
    const timer = setInterval(reload, 60_000);
    return () => clearInterval(timer);
  }, [sitting, reload]);

  const start = async (paper: Paper) => {
    // Full screen has to be asked for directly from the click
    if (document.fullscreenEnabled) document.documentElement.requestFullscreen().catch(() => {});
    setStarting(paper.id);
    try {
      const res = await api.post(`/student-portal/exams/${paper.id}/start`);
      setSitting({ paperId: paper.id, data: res.data.data });
    } catch (err) {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      showError(err, 'Could not start the exam');
      reload();
    } finally {
      setStarting(null);
    }
  };

  const paperRow = (p: Paper) => (
    <div key={p.id} className={row}>
      <div>
        <div className="font-semibold text-slate-900">{p.subject.name} <span className="font-mono text-xs text-muted-foreground">{p.subject.code}</span></div>
        <div className="text-xs text-slate-600 mt-1">{p.examTitle}</div>
        <div className="text-xs text-muted-foreground mt-1">{new Date(p.startsAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })} · {p.durationMinutes} min · {p.maxMarks} marks</div>
      </div>
      <div className="flex items-center gap-2">
        <span className="rounded-full bg-white px-3 py-1 text-[11px] font-semibold text-slate-700">{STATE[p.state]}</span>
        {p.state === 'open' && <Button className={primaryButton} disabled={starting !== null} onClick={() => start(p)}>{p.started ? 'Continue exam' : 'Start exam'}</Button>}
      </div>
    </div>
  );

  return (
    <div className="space-y-4">
      {open.length > 0 && (
        <div className={card}>
          <div className="px-6 py-4 border-b border-slate-100">
            <h3 className="text-lg font-semibold tracking-tight text-slate-900">Happening now</h3>
            <p className="text-sm text-muted-foreground mt-0.5">Stay on the exam screen until you submit. Leaving it gives a warning, and then submits your exam.</p>
          </div>
          <div className="p-4 sm:p-5 space-y-3">{open.map(paperRow)}</div>
        </div>
      )}
      <div className={card}>
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
          <h3 className="text-lg font-semibold tracking-tight text-slate-900">Exam timetable</h3>
          <Button variant="outline" className={outlineButton} onClick={reload}>Refresh</Button>
        </div>
        <div className="p-4 sm:p-5">
          <ListBody loading={list.loading} count={list.rows.length} empty="No exams have been scheduled for you.">{list.rows.map(paperRow)}</ListBody>
          <ListPagination total={list.total} page={list.page} pageSize={list.pageSize} onPageChange={list.setPage} onPageSizeChange={list.setPageSize} />
        </div>
      </div>
      <StudentResults />
      {sitting && <ExamRunner paperId={sitting.paperId} sitting={sitting.data} onClose={() => { setSitting(null); reload(); }} />}
    </div>
  );
}
