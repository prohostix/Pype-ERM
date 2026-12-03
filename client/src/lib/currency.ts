// Organisation currency for the whole app. Amounts are plain numbers; only the symbol and the
// digit grouping change. The code is loaded once after login (see CurrencyBoundary in App.tsx).

export interface CurrencyOption { code: string; name: string; symbol: string; locale: string }

export const FALLBACK_CURRENCIES: CurrencyOption[] = [
  { code: 'INR', name: 'Indian Rupee', symbol: '₹', locale: 'en-IN' },
  { code: 'USD', name: 'US Dollar', symbol: '$', locale: 'en-US' },
];

let options: CurrencyOption[] = FALLBACK_CURRENCIES;
let current: CurrencyOption = FALLBACK_CURRENCIES[0];

export function setCurrencyOptions(list: CurrencyOption[]) {
  if (Array.isArray(list) && list.length) options = list;
}

export function setCurrency(code?: string | null) {
  current = options.find((c) => c.code === (code || '').toUpperCase()) || options[0];
}

export const getCurrencyCode = () => current.code;

/** Currency symbol, e.g. "₹" or "$". Use in place of a hardcoded ₹. */
export const CS = () => current.symbol;

/** Locale for formatting amounts (Indian grouping for INR, international for the rest). */
export const numLocale = () => current.locale;

/** "₹1,23,456" / "$123,456" */
export const money = (n: number | string | null | undefined, opts?: Intl.NumberFormatOptions) =>
  `${current.symbol}${Number(n || 0).toLocaleString(current.locale, opts)}`;

/** Short form of a large amount: lakh/crore for Indian grouping, K/M/B otherwise. e.g. "₹1.20 L", "$120.00K" */
export const compactMoney = (n: number, digits = 2): string => {
  const v = Math.abs(Number(n) || 0);
  const sign = Number(n) < 0 ? '-' : '';
  const s = current.symbol;
  if (current.locale === 'en-IN') {
    if (v >= 1e7) return `${sign}${s}${(v / 1e7).toFixed(digits)} Cr`;
    if (v >= 1e5) return `${sign}${s}${(v / 1e5).toFixed(digits)} L`;
  } else {
    if (v >= 1e9) return `${sign}${s}${(v / 1e9).toFixed(digits)}B`;
    if (v >= 1e6) return `${sign}${s}${(v / 1e6).toFixed(digits)}M`;
    if (v >= 1e3) return `${sign}${s}${(v / 1e3).toFixed(digits)}K`;
  }
  return `${sign}${s}${Math.round(v).toLocaleString(current.locale)}`;
};

/** Full amount, never shortened: "₹15,83,500" (up to 2 decimals, so paise are not lost). */
export const moneyFull = (n: number | string | null | undefined) =>
  money(n, { maximumFractionDigits: 2 });

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

const below100 = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`);
const below1000 = (n: number) => {
  const h = Math.floor(n / 100);
  const r = n % 100;
  return [h ? `${ONES[h]} Hundred` : '', below100(r)].filter(Boolean).join(' ');
};

/** Whole number in words. Indian grouping (Lakh, Crore) for en-IN, otherwise Thousand, Million, Billion. */
const wholeInWords = (n: number, indian: boolean): string => {
  if (n === 0) return 'Zero';
  const parts: string[] = [];
  let rest = n;
  if (indian) {
    const crore = Math.floor(rest / 1e7);
    // Crores beyond 99 are said as "N Crore" with N in hundreds (e.g. 125 Crore)
    if (crore) parts.push(`${wholeInWords(crore, true)} Crore`);
    rest %= 1e7;
    const lakh = Math.floor(rest / 1e5);
    if (lakh) parts.push(`${below100(lakh)} Lakh`);
    rest %= 1e5;
    const thousand = Math.floor(rest / 1e3);
    if (thousand) parts.push(`${below100(thousand)} Thousand`);
    rest %= 1e3;
  } else {
    for (const [size, name] of [[1e12, 'Trillion'], [1e9, 'Billion'], [1e6, 'Million'], [1e3, 'Thousand']] as const) {
      const chunk = Math.floor(rest / size);
      if (chunk) parts.push(`${below1000(chunk)} ${name}`);
      rest %= size;
    }
  }
  if (rest) parts.push(below1000(rest));
  return parts.join(' ');
};

const UNITS: Record<string, [string, string]> = {
  INR: ['Rupees', 'Paise'], NPR: ['Rupees', 'Paisa'], LKR: ['Rupees', 'Cents'], PKR: ['Rupees', 'Paisa'],
  USD: ['Dollars', 'Cents'], AUD: ['Dollars', 'Cents'], CAD: ['Dollars', 'Cents'], SGD: ['Dollars', 'Cents'], NZD: ['Dollars', 'Cents'],
  EUR: ['Euro', 'Cents'], GBP: ['Pounds', 'Pence'], AED: ['Dirhams', 'Fils'], SAR: ['Riyals', 'Halalas'],
};

/**
 * "Fifteen Lakh Eighty Three Thousand Five Hundred Rupees Only" for the organisation currency.
 * Paise are included when present. Negative amounts start with "Minus".
 */
export const amountInWords = (value: number | string | null | undefined): string => {
  const num = Math.round((Number(value) || 0) * 100) / 100;
  const abs = Math.abs(num);
  const whole = Math.floor(abs);
  const minor = Math.round((abs - whole) * 100);
  const [major, minorName] = UNITS[current.code] || [current.code, 'Cents'];
  const indian = current.locale === 'en-IN';
  const text = [
    `${wholeInWords(whole, indian)} ${major}`,
    minor ? `and ${wholeInWords(minor, indian)} ${minorName}` : '',
    'Only',
  ].filter(Boolean).join(' ');
  return num < 0 ? `Minus ${text}` : text;
};
