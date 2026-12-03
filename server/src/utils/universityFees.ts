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
