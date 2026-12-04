import { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';
import { mayOn } from '@/lib/access';
import { LeaveAllocationGenerateDialog } from '@/components/panels/LeaveAllocationGenerateDialog';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Asks HR to generate the next leave month when the current one is about to end (or has no allocation). */
export function LeaveAllocationReminder() {
  const { user } = useAuth();
  const isHr = !!user && ['hr_admin', 'hr_sub_admin'].includes((user as any).role) && mayOn(user as any, 'leave_allocation', 'create', true);
  const [target, setTarget] = useState<{ year: number; month: number; from: string; to: string; missing: number; reason: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState(false);

  const snoozeKey = `leave-allocation-snooze:${(user as any)?.organizationId}:${new Date().toISOString().slice(0, 10)}`;

  const load = () => api.get('/hr/leave-allocations/status').then(res => {
    const t = res.data.data?.target || null;
    setTarget(t);
    setOpen(!!t && !localStorage.getItem(snoozeKey));
  }).catch(() => {});

  useEffect(() => { if (isHr) load(); }, [isHr]);

  if (!isHr || !target) return null;
  const name = `${MONTHS[target.month - 1]} ${target.year}`;

  return (
    <>
      <Dialog open={open && !review} onOpenChange={o => { if (!o) { localStorage.setItem(snoozeKey, '1'); setOpen(false); } }}>
        <DialogContent className="max-w-md rounded-[2rem] border-0 bg-white p-6 sm:p-8">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-xl font-semibold tracking-tight"><CalendarClock className="w-5 h-5" />Leave allocation for {name}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-slate-600">
            {target.reason === 'ending_soon'
              ? `The current leave month ends soon. ${name} (${target.from} to ${target.to}) has no leave allocation yet for ${target.missing} employee${target.missing === 1 ? '' : 's'}.`
              : `${target.missing} employee${target.missing === 1 ? ' has' : 's have'} no leave allocation for ${name} (${target.from} to ${target.to}). Until it is generated, their earlier allocation is used.`}
          </p>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => { localStorage.setItem(snoozeKey, '1'); setOpen(false); }}>Remind me later</Button>
            <Button onClick={() => setReview(true)}>Review and generate</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <LeaveAllocationGenerateDialog open={review} target={target} onClose={() => { setReview(false); setOpen(false); }} onDone={load} />
    </>
  );
}
