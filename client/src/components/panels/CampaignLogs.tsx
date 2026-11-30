import { useEffect, useRef, useState } from 'react';
import { History, RefreshCw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ListPagination } from '@/components/ui/list-pagination';
import { toast } from 'sonner';
import api from '@/lib/api';
import { CardHeading, cardClass, fieldClass } from './CampaignShared';

interface Log {
  id: string;
  createdAt: string;
  recipient: string | null;
  recipientName: string | null;
  subject: string | null;
  content: string | null;
  status: string;
  errorMessage: string | null;
  sender: { name: string } | null;
}

/** Send history of one campaign channel. `refreshKey` changes while a campaign sends, to reload the list. */
export function CampaignLogs({ channel, refreshKey }: { channel: 'email' | 'whatsapp'; refreshKey: string }) {
  const [rows, setRows] = useState<Log[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const [status, setStatus] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);
  const latestRequest = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => { setSearch(searchInput.trim()); setPage(1); }, 350);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const requestId = ++latestRequest.current;
    setLoading(true);
    api.get(`/communications/${channel}/logs`, { params: { page, limit, status, search } })
      .then(res => {
        if (requestId !== latestRequest.current) return;
        setRows(res.data.data);
        setTotal(res.data.total);
      })
      .catch(e => {
        if (requestId !== latestRequest.current) return;
        toast.error(e.response?.data?.message || 'Failed to load the send history');
      })
      .finally(() => { if (requestId === latestRequest.current) setLoading(false); });
  }, [channel, page, limit, status, search, reload, refreshKey]);

  return (
    <div className={cardClass}>
      <CardHeading icon={History} title="Send history" hint={channel === 'email' ? 'Every bulk email, one row per recipient' : 'Every campaign message, one row per recipient. Sent means Gupshup accepted it.'} />
      <div className="p-5 sm:p-6 space-y-4">
        <div className="flex gap-2 flex-wrap">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label="Search history" placeholder="Search recipient or message" className={`${fieldClass} pl-9`} value={searchInput} onChange={e => setSearchInput(e.target.value)} />
          </div>
          <select aria-label="Status" value={status} onChange={e => { setStatus(e.target.value); setPage(1); }} className={`${fieldClass} px-3 text-sm`}>
            <option value="">All statuses</option>
            <option value="sent">Sent</option>
            <option value="failed">Failed</option>
          </select>
          <Button type="button" variant="outline" size="icon" aria-label="Refresh history" className="h-11 w-11 rounded-xl" onClick={() => setReload(n => n + 1)}>
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </Button>
        </div>

        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground text-center py-10 rounded-2xl bg-[#f4f6f3]">{loading ? 'Loading...' : 'Nothing has been sent yet, or nothing matches.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs font-semibold text-slate-500 border-b border-slate-100">
                  <th className="py-2.5 pr-4">Sent on</th>
                  <th className="py-2.5 pr-4">Recipient</th>
                  <th className="py-2.5 pr-4">{channel === 'email' ? 'Subject' : 'Message'}</th>
                  <th className="py-2.5 pr-4">Sent by</th>
                  <th className="py-2.5">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map(log => {
                  const message = (channel === 'email' ? log.subject : log.content) || '';
                  return (
                    <tr key={log.id} className="align-top">
                      <td className="py-3 pr-4 whitespace-nowrap text-muted-foreground">{new Date(log.createdAt).toLocaleString()}</td>
                      <td className="py-3 pr-4">
                        <span className="block font-medium">{log.recipientName || '-'}</span>
                        <span className="block text-xs text-muted-foreground">{log.recipient}</span>
                      </td>
                      <td className="py-3 pr-4 max-w-[280px]"><span className="block truncate" title={message}>{message}</span></td>
                      <td className="py-3 pr-4 text-muted-foreground">{log.sender?.name || '-'}</td>
                      <td className="py-3">
                        <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${log.status === 'failed' ? 'bg-rose-50 text-rose-700' : 'bg-[#eaf6e6] text-[#256c1d]'}`}>
                          {log.status === 'failed' ? 'Failed' : 'Sent'}
                        </span>
                        {log.status === 'failed' && log.errorMessage && <span className="block mt-1 text-xs text-muted-foreground max-w-[220px]">{log.errorMessage}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <ListPagination total={total} page={page} pageSize={limit} onPageChange={setPage} onPageSizeChange={size => { setLimit(size); setPage(1); }} />
      </div>
    </div>
  );
}
