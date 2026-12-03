import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import api from '@/lib/api';

/**
 * One page of a server-paginated list. Searching waits for typing to pause, goes back to page 1,
 * and an answer to an older request is ignored.
 */
export function useServerList<Row, Stats = unknown, Extra = unknown>(endpoint: string, failMessage: string, filters: Record<string, string | undefined> = {}) {
  const [rows, setRows] = useState<Row[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [extra, setExtra] = useState<Extra | null>(null);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  // Changing a filter goes back to page 1
  const filterKey = JSON.stringify(filters);
  const [seenFilters, setSeenFilters] = useState(filterKey);
  if (seenFilters !== filterKey) {
    setSeenFilters(filterKey);
    setPage(1);
  }

  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchInput.trim() === search) return;
      setSearch(searchInput.trim());
      setPage(1);
    }, 400);
    return () => clearTimeout(timer);
  }, [searchInput, search]);

  useEffect(() => {
    let outdated = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLoading(true);
    api.get(endpoint, { params: { ...JSON.parse(filterKey), page, limit: pageSize, search: search || undefined } })
      .then((res) => {
        if (outdated) return;
        setRows(res.data.data || []);
        setTotal(res.data.total ?? 0);
        setStats(res.data.stats ?? null);
        setExtra(res.data.counts ?? null);
      })
      .catch(() => { if (!outdated) toast.error(failMessage); })
      .finally(() => { if (!outdated) setLoading(false); });
    return () => { outdated = true; };
  }, [endpoint, page, pageSize, search, refreshKey, failMessage, filterKey]);

  const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
  return {
    rows, stats, extra, total, loading, page, setPage, pageSize, searchInput, setSearchInput, refresh,
    setPageSize: (n: number) => { setPageSize(n); setPage(1); },
  };
}
