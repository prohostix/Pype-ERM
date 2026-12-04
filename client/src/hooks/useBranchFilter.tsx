import { useEffect, useState } from 'react';
import api from '@/lib/api';
import { useAuth } from '@/hooks/useAuth';

export interface BranchOption { id: string; name: string }

/**
 * Branch choice for screens that list employees. Someone locked to one branch never gets a choice
 * (the server already limits them); everyone else can narrow to a branch or see all of them.
 */
export function useBranchFilter() {
  const { user } = useAuth();
  const locked = !!(user as any)?.branchId && !['superadmin', 'org_admin', 'ceo', 'general_manager'].includes((user as any)?.role);
  const [branches, setBranches] = useState<BranchOption[]>([]);
  const [branchId, setBranchId] = useState('');

  useEffect(() => {
    if (locked) return;
    api.get('/org/branches')
      .then(res => setBranches(((res.data.data || res.data || []) as any[]).map(b => ({ id: b.id, name: b.name }))))
      .catch(() => {});
  }, [locked]);

  return { locked, branches, branchId, setBranchId: setBranchId as (v: string) => void, show: !locked && branches.length > 1 };
}

export function BranchSelect({ filter, className = '' }: { filter: ReturnType<typeof useBranchFilter>; className?: string }) {
  if (!filter.show) return null;
  return (
    <select
      className={`h-11 rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 outline-none focus:border-[#54b947] ${className}`}
      value={filter.branchId}
      onChange={e => filter.setBranchId(e.target.value)}
      aria-label="Branch"
    >
      <option value="">All branches</option>
      {filter.branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
    </select>
  );
}
