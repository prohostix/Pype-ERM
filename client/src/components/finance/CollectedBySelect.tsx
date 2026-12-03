import { useEffect, useState } from 'react';
import { Label } from '@/components/ui/label';
import api from '@/lib/api';

interface Props {
  value: string;
  onChange: (userId: string) => void;
}

/** Optional: the collection agent who followed the student up, so the agent gets credit for this receipt. */
export function CollectedBySelect({ value, onChange }: Props) {
  const [agents, setAgents] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    let outdated = false;
    api.get('/finance/collection-agents')
      .then((res) => { if (!outdated) setAgents(res.data.data || []); })
      .catch(() => {});
    return () => { outdated = true; };
  }, []);

  // Nothing to choose from until agents have been appointed
  if (!agents.length) return null;
  return (
    <div>
      <Label>Collected by (optional)</Label>
      <select
        className="w-full h-11 rounded-xl border border-transparent bg-[#f4f6f3] px-3 text-sm outline-none focus:bg-white focus:border-[#54b947]"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">Not credited to an agent</option>
        {agents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>
    </div>
  );
}
