import { useEffect, useRef, useState } from 'react';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import api from '@/lib/api';

interface PostingAccount {
  id: string;
  accountName: string;
  bankName: string;
  accountNumber: string;
  kind: string;
  isPrimary: boolean;
}

const label = (a: PostingAccount) =>
  a.kind === 'cash' ? 'Cash in hand' : `${a.bankName} ••${a.accountNumber.slice(-4)}${a.isPrimary ? ' (Primary)' : ''}`;

interface Props {
  value: string;
  onChange: (accountId: string) => void;
  /** Payment method: cash preselects cash in hand, anything else the primary account. */
  method?: string;
  text: string;
  /** Leave the selection alone when editing a saved record. */
  keepValue?: boolean;
}

/** Chooses which account money goes into or comes out of. */
export function AccountSelect({ value, onChange, method, text, keepValue }: Props) {
  const [accounts, setAccounts] = useState<PostingAccount[]>([]);
  const chosenByUser = useRef(false);

  useEffect(() => {
    let outdated = false;
    api.get('/finance/posting-accounts')
      .then((res) => { if (!outdated) setAccounts(res.data.data || []); })
      .catch(() => {});
    return () => { outdated = true; };
  }, []);

  // Preselect until the person picks one themselves
  useEffect(() => {
    if (chosenByUser.current || keepValue || !accounts.length) return;
    const cash = accounts.find((a) => a.kind === 'cash');
    const bank = accounts.find((a) => a.isPrimary && a.kind === 'bank') || accounts.find((a) => a.kind === 'bank');
    const wantsCash = String(method || '').toLowerCase() === 'cash';
    const pick = wantsCash ? cash : (bank || cash);
    if (pick && pick.id !== value) onChange(pick.id);
  }, [accounts, method, keepValue]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div>
      <Label>{text}</Label>
      <Select value={value || undefined} onValueChange={(id) => { chosenByUser.current = true; onChange(id); }}>
        <SelectTrigger><SelectValue placeholder="Select account" /></SelectTrigger>
        <SelectContent>
          {accounts.map((a) => <SelectItem key={a.id} value={a.id}>{label(a)}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}
