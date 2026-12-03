// Expense types and categories offered on the expense form.
// Categories already stored on older claims (free text such as "travel") stay valid.

export const EXPENSE_TYPES = ['Direct Expenses', 'Indirect Expenses', 'Deposits/Advances'] as const;

// The categories almost every organization needs. A new organization starts from these and then manages its own list.
// University payment categories are not here: they are made from the organization's own universities.
export const COMMON_CATEGORIES = [
  'Academic Expenses', 'Accommodation Expenses', 'Advertisement Charges', 'Asset Purchase', 'Audit Charges',
  'Bank Charges & Commission', 'Charitable Donations', 'Commission', "Director's Expense", 'Domain & Software Charges',
  'Duties & Taxes', 'Electricity Charges', 'Flat Rent & Maint', 'Housekeeping Charges', 'Incentives', 'Marketing Expenses',
  'Miscellaneous Expenses', 'Office Expenses', 'Postage and Courier Expense', 'Printing Charges', 'Programs & Events Expenses',
  'Rent', 'Repair & Maintenance', 'Salary', 'Staff Welfare Expenses', 'Stationery Expenses', 'Telephone & Internet Charges',
  'Travelling Expenses', 'Uniform Stitching Charges', 'Waste Disposal', 'Rent Deposit', 'Unidentified Expense', 'Petty Cash',
  'Service Charges', 'Refund', 'Drinking Water Charges',
] as const;

export interface CategoryEntry { name: string; active: boolean; expenseType?: string | null }

// What the old form offered, still sent by older app versions and stored on existing claims
export const LEGACY_CATEGORIES = ['travel', 'food', 'supplies', 'equipment', 'other'] as const;

export const universityCategory = (universityName: string) => `${universityName} - University Payment`;

/** One name for comparing: no extra spaces, no difference in capitals. */
export const sameName = (a: string, b: string) => a.trim().replace(/\s+/g, ' ').toLowerCase() === b.trim().replace(/\s+/g, ' ').toLowerCase();
export const cleanName = (value: unknown) => String(value ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);

export const isKnownType = (value: string) => (EXPENSE_TYPES as readonly string[]).includes(value);

/** A stored bill: a private key made by the bill upload, or an older receipt link. Returns the S3 key, or null. */
export const BILL_KEY = /^expensebill-\d+-\d+\.(jpe?g|png|webp|pdf)$/;
export const billKeyOf = (entry: unknown): string | null => {
  if (typeof entry !== 'string' || !entry) return null;
  const key = entry.split('?')[0].split('/').pop() || '';
  return key && !key.includes('..') ? key : null;
};
