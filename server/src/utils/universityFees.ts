// What a student owes a university, and the commission the university owes back.
// Same rules the University Payments and Commissions screens have always used, now worked out on the server.

const num = (x: unknown) => Number(x) || 0;
const round = (n: number) => Math.round(n * 100) / 100;

export interface FeeStructureLike {
  sessionId?: string | null;
  specialisation?: string | null;
  universityFee?: number | null;
  commissionRate?: number | null;
  yearlyFees?: unknown;
  billingCycle?: string | null;
}

export interface UniversityAmounts {
  universityFee: number;
  commissionRate: number;
  expectedCommission: number;
}

/** The structure for a student: same session and specialisation, then same session, then the first one. */
export const structureFor = <T extends FeeStructureLike>(list: T[] | undefined | null, sessionId?: string | null, specialisation?: string | null): T | undefined => {
  if (!list?.length) return undefined;
  return list.find((f) => f.sessionId === sessionId && f.specialisation === specialisation)
    ?? list.find((f) => f.sessionId === sessionId && !f.specialisation)
    ?? list[0];
};

export const amountsFor = (fs: FeeStructureLike | undefined): UniversityAmounts => {
  if (!fs) return { universityFee: 0, commissionRate: 0, expectedCommission: 0 };
  const yearly = Array.isArray(fs.yearlyFees) ? (fs.yearlyFees as any[]) : [];
  if ((fs.billingCycle === 'per_year' || fs.billingCycle === 'per_semester') && yearly.length > 0) {
    let fee = 0;
    let commission = 0;
    for (const y of yearly) {
      const f = num(y?.universityFee);
      fee += f;
      commission += (f * num(y?.commissionRate)) / 100;
    }
    return { universityFee: round(fee), commissionRate: num(yearly[0]?.commissionRate), expectedCommission: round(commission) };
  }
  const fee = num(fs.universityFee);
  const rate = num(fs.commissionRate);
  return { universityFee: round(fee), commissionRate: rate, expectedCommission: round((fee * rate) / 100) };
};

export const PAYMENT_MODES = ['cash', 'bank_transfer', 'upi', 'cheque', 'card', 'demand_draft', 'other'] as const;
export type PaymentMode = typeof PAYMENT_MODES[number];

/** A calendar day from a form (YYYY-MM-DD). Not in the future; defaults to now. 'invalid' when unreadable. */
export const readDay = (value: unknown): Date | 'invalid' => {
  if (value === undefined || value === null || value === '') return new Date();
  const text = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return 'invalid';
  const day = new Date(`${text}T12:00:00Z`);
  if (isNaN(day.getTime()) || day.getTime() > Date.now() + 86400000) return 'invalid';
  return day;
};

export interface FeePeriod { index: number; name: string; fee: number; dueDate: string | null }
export interface PeriodRow extends FeePeriod { paid: number; balance: number; overdue: boolean; status: 'full' | 'partial' | 'unpaid' | 'none' }

/** Every year or semester the university charges for. A structure with no breakdown is one "Full course" period. */
export const periodsFor = (fs: FeeStructureLike & { dueDate?: Date | string | null } | undefined): FeePeriod[] => {
  if (!fs) return [];
  const yearly = Array.isArray(fs.yearlyFees) ? (fs.yearlyFees as any[]) : [];
  if ((fs.billingCycle === 'per_year' || fs.billingCycle === 'per_semester') && yearly.length > 0) {
    const word = fs.billingCycle === 'per_semester' ? 'Semester' : 'Year';
    return yearly.map((y, i) => ({
      index: i,
      name: String(y?.periodName || '').trim() || `${word} ${i + 1}`,
      fee: round(num(y?.universityFee)),
      dueDate: y?.dueDate ? String(y.dueDate).slice(0, 10) : null,
    }));
  }
  const due = fs.dueDate ? new Date(fs.dueDate).toISOString().slice(0, 10) : null;
  return [{ index: 0, name: 'Full course', fee: round(num(fs.universityFee)), dueDate: due }];
};

/**
 * Splits what was paid across the periods. A payment tagged with a period goes to it;
 * untagged (older) payments fill the earliest periods that still have a balance.
 */
export const allocatePayments = (periods: FeePeriod[], payments: { periodIndex: number | null; amount: number }[], today = new Date().toISOString().slice(0, 10)): PeriodRow[] => {
  const paid = periods.map(() => 0);
  let loose = 0;
  for (const p of payments) {
    if (p.periodIndex !== null && p.periodIndex >= 0 && p.periodIndex < periods.length) paid[p.periodIndex] += p.amount;
    else loose += p.amount;
  }
  periods.forEach((per, i) => {
    if (loose <= 0) return;
    const take = Math.min(loose, Math.max(0, per.fee - paid[i]));
    paid[i] += take;
    loose -= take;
  });
  // Anything left over (more paid than the fees add up to) stays on the last period so the total still matches
  if (loose > 0 && periods.length) paid[periods.length - 1] += loose;
  return periods.map((per, i) => {
    const p = round(paid[i]);
    const balance = round(Math.max(0, per.fee - p));
    return {
      ...per, paid: p, balance,
      overdue: balance > 0 && !!per.dueDate && per.dueDate < today,
      status: per.fee <= 0 ? 'none' : p >= per.fee ? 'full' : p > 0 ? 'partial' : 'unpaid',
    };
  });
};

/**
 * Which periods a student has reached. Semester 1 is the admission; the rest open when the student re-registers into them.
 * A year opens with its first semester (year 2 = semester 3). A program without semesters has nothing to re-register into, so everything is open.
 */
export const reachedIndexes = (periods: FeePeriod[], billingCycle: string | null | undefined, hasSemesters: boolean, done: number[]): Set<number> => {
  if (!hasSemesters || (billingCycle !== 'per_semester' && billingCycle !== 'per_year')) return new Set(periods.map((p) => p.index));
  const first = (i: number) => (billingCycle === 'per_year' ? 2 * i + 1 : i + 1);
  return new Set(periods.filter((p) => p.index === 0 || done.includes(first(p.index))).map((p) => p.index));
};

/** What the student owes the university for the periods reached so far. */
export const reachedFee = (fs: FeeStructureLike | undefined, hasSemesters: boolean, done: number[]): number => {
  const periods = periodsFor(fs);
  const open = reachedIndexes(periods, fs?.billingCycle, hasSemesters, done);
  return round(periods.filter((p) => open.has(p.index)).reduce((t, p) => t + p.fee, 0));
};
