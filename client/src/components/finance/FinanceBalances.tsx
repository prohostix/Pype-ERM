import { useState } from 'react';
import { Landmark, Pencil, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { toast } from 'sonner';
import api from '@/lib/api';
import { amountInWords, moneyFull } from '@/lib/currency';

export interface BalanceAccount {
  id: string; kind: string; isPrimary: boolean; bankName: string; accountName: string; accountNumber: string;
  balance: number; updatedAt: string | null; updatedByName: string | null;
}

interface Props {
  cash: number;
  bank: number;
  accounts: BalanceAccount[];
  bankUpdatedAt: string | null;
  bankUpdatedByName: string | null;
  canUpdate: boolean;
  onUpdated: () => void;
}

const stamp = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });

const accountLabel = (a: BalanceAccount) => `${a.bankName} ••${a.accountNumber.slice(-4)}${a.isPrimary ? ' (Primary)' : ''}`;

/** Cash in hand and bank balance side by side, with a way to correct the bank balance. */
export function FinanceBalances({ cash, bank, accounts, bankUpdatedAt, bankUpdatedByName, canUpdate, onUpdated }: Props) {
  const bankAccounts = accounts.filter((a) => a.kind === 'bank');
  const [open, setOpen] = useState(false);
  const [accountId, setAccountId] = useState('');
  const [balance, setBalance] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const account = bankAccounts.find((a) => a.id === accountId);
  const entered = balance === '' ? null : Number(balance);
  const validEntry = entered !== null && Number.isFinite(entered);
  const difference = account && validEntry ? Math.round((entered - account.balance) * 100) / 100 : 0;

  const openDialog = () => {
    const first = bankAccounts.find((a) => a.isPrimary) || bankAccounts[0];
    setAccountId(first?.id || '');
    setBalance(first ? String(first.balance) : '');
    setNote('');
    setOpen(true);
  };

  const pickAccount = (id: string) => {
    setAccountId(id);
    const next = bankAccounts.find((a) => a.id === id);
    if (next) setBalance(String(next.balance));
  };

  const save = async () => {
    if (!account || !validEntry) return;
    setSaving(true);
    try {
      const res = await api.post(`/finance/bank-accounts/${account.id}/balance`, { balance: entered, expectedBalance: account.balance, note });
      toast.success(res.data.data?.changed ? 'Bank balance updated' : 'Balance already matches, nothing changed');
      setOpen(false);
      onUpdated();
    } catch (err: any) {
      toast.error(err.response?.data?.message || 'Failed to update balance');
      if (err.response?.status === 409) onUpdated();
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-3xl bg-white border border-slate-100 p-5 sm:p-6">
          <div className="flex items-center gap-2 text-sm font-medium text-slate-500"><Wallet className="w-4 h-4" />Cash Balance</div>
          <p className="text-3xl font-semibold tracking-tight text-slate-900 mt-2 break-words">{moneyFull(cash)}</p>
          <p className="text-xs text-muted-foreground mt-2">({amountInWords(cash)})</p>
          <p className="text-xs text-muted-foreground mt-1">Cash in hand</p>
        </div>

        <div className="rounded-3xl bg-white border border-slate-100 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-medium text-slate-500"><Landmark className="w-4 h-4" />Bank Balance</div>
            {canUpdate && (
              <Button variant="outline" size="sm" className="h-9 rounded-full px-4" onClick={openDialog} disabled={!bankAccounts.length}>
                <Pencil className="w-3.5 h-3.5 mr-1.5" />Update balance
              </Button>
            )}
          </div>
          <p className="text-3xl font-semibold tracking-tight text-slate-900 mt-2 break-words">{moneyFull(bank)}</p>
          <p className="text-xs text-muted-foreground mt-2">({amountInWords(bank)})</p>
          <p className="text-xs text-muted-foreground mt-1">
            {bankUpdatedAt ? `Updated ${stamp(bankUpdatedAt)}${bankUpdatedByName ? ` by ${bankUpdatedByName}` : ''}` : 'Not updated manually yet'}
          </p>
          {bankAccounts.length > 1 && (
            <div className="mt-3 pt-3 border-t border-slate-100 space-y-1.5">
              {bankAccounts.map((a) => (
                <div key={a.id} className="flex justify-between gap-3 text-xs">
                  <span className="text-slate-600 truncate">{accountLabel(a)}</span>
                  <span className="font-semibold text-slate-900 shrink-0">{moneyFull(a.balance)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="wizard-form rounded-[2rem] border-0 bg-white p-6 sm:p-8" style={{ fontFamily: 'Urbanist, ui-sans-serif, system-ui, sans-serif' }}>
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold tracking-tight">Update bank balance</DialogTitle>
            <DialogDescription>Enter the balance shown by the bank. The difference is recorded as an adjustment in the account statement.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            {bankAccounts.length > 1 && (
              <div>
                <Label>Account</Label>
                <Select value={accountId} onValueChange={pickAccount}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{bankAccounts.map((a) => <SelectItem key={a.id} value={a.id}>{accountLabel(a)}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            )}
            {account && <p className="text-sm text-muted-foreground">Current balance: <span className="font-semibold text-slate-900">{moneyFull(account.balance)}</span></p>}
            <div>
              <Label>New balance</Label>
              <Input type="number" step="0.01" value={balance} onChange={(e) => setBalance(e.target.value)} />
              {validEntry && <p className="text-xs text-muted-foreground mt-1.5">({amountInWords(entered)})</p>}
              {validEntry && account && difference !== 0 && (
                <p className={`text-xs mt-1 font-medium ${difference > 0 ? 'text-[#256c1d]' : 'text-red-600'}`}>
                  {difference > 0 ? 'Increase' : 'Decrease'} of {moneyFull(Math.abs(difference))}
                </p>
              )}
            </div>
            <div>
              <Label>Note (optional)</Label>
              <Input value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Matched with bank statement" />
            </div>
            <div className="flex justify-end gap-2 pt-4 border-t">
              <Button type="button" variant="outline" className="h-11 px-6 rounded-full" onClick={() => setOpen(false)}>Cancel</Button>
              <Button type="button" className="h-11 px-6 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold" disabled={!validEntry || !account || saving} onClick={save}>
                {saving ? 'Saving…' : 'Save balance'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
