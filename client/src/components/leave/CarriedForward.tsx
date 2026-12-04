interface Grant { id: string; remaining: number; startDate: string; expiresOn: string; state: string }
const fmt = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** Carry-forward days HR has given, with when they can be used and when they expire. */
export function CarriedForward({ info }: { info?: { total: number; grants: Grant[] } }) {
  const grants = (info?.grants || []).filter(g => g.remaining > 0);
  if (!grants.length) return null;
  return (
    <div className="mt-2 space-y-1">
      {grants.map(g => (
        <div key={g.id} className="text-xs rounded-lg bg-[#eaf6e6] text-[#256c1d] px-2 py-1">
          {g.remaining.toFixed(1)} day{g.remaining === 1 ? '' : 's'} carried forward
          {g.state === 'upcoming' ? `, usable from ${fmt(g.startDate)}` : ''}, expires {fmt(g.expiresOn)}
        </div>
      ))}
    </div>
  );
}
