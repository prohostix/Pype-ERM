/**
 * Custom enrollment form fields (per university) - client side.
 * The name check below is a copy of server/src/utils/customFields.ts so the admin form can warn as you type;
 * the server runs the same check on save and is the one that decides. Keep the two in step.
 */
export type CustomFieldType = 'text' | 'number' | 'file';

export interface CustomFieldDefinition {
  key: string;
  label: string;
  type: CustomFieldType;
  required: boolean;
  active: boolean;
  helpText?: string;
  maxLength?: number;
  multiline?: boolean;
  min?: number;
  max?: number;
  integerOnly?: boolean;
  unit?: string;
}

export const MAX_CUSTOM_FIELDS = 20;
export const MAX_LABEL = 60;

// ---------------------------------------------------------------------------------------------------------------
// Name comparison
// ---------------------------------------------------------------------------------------------------------------

// Look-alike letters from other scripts, folded to Latin so "Аadhaar" (Cyrillic А) can't slip through.
const HOMOGLYPHS: Record<string, string> = {
  'а': 'a', 'е': 'e', 'о': 'o', 'р': 'p', 'с': 'c', 'х': 'x', 'у': 'y', 'і': 'i', 'ѕ': 's', 'ј': 'j', 'һ': 'h',
  'α': 'a', 'ο': 'o', 'ρ': 'p', 'ν': 'v', 'ι': 'i', 'κ': 'k', 'τ': 't',
};

const TOKEN_ALIASES: Record<string, string> = {
  fathers: 'father', mothers: 'mother', dad: 'father', mom: 'mother', mum: 'mother',
  specialization: 'specialisation', adhaar: 'aadhaar', aadhar: 'aadhaar', adhar: 'aadhaar', aadhaarcard: 'aadhaar',
  mobile: 'phone', telephone: 'phone', cell: 'phone', alternative: 'alternate', alt: 'alternate',
  pin: 'pincode', zip: 'pincode', postcode: 'pincode', birthday: 'dob',
};

const tokenize = (label: string): string[] => {
  let s = String(label || '').normalize('NFKC').toLowerCase();
  s = s.replace(/[Ѐ-ӿͰ-Ͽ]/g, ch => HOMOGLYPHS[ch] || ch);
  s = s.replace(/['’`´]/g, '');                 // father's -> fathers
  s = s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); // punctuation, dashes, underscores -> space
  if (!s) return [];
  const tokens = s.split(/\s+/).map(t => TOKEN_ALIASES[t] || t);
  // "e mail" -> "email", "date of birth" -> "dob"
  const joined = tokens.join(' ')
    .replace(/\be mail\b/g, 'email')
    .replace(/\bdate of birth\b/g, 'dob')
    .replace(/\bbirth date\b/g, 'dob')
    .replace(/\bplus two\b/g, 'plustwo')
    .replace(/\bplus 2\b/g, 'plustwo')
    .replace(/\bpin code\b/g, 'pincode')
    .replace(/\bpostal code\b/g, 'pincode')
    .replace(/\bzip code\b/g, 'pincode');
  return joined.split(' ').filter(Boolean);
};

/** Canonical comparison form of a name */
export const normalizeName = (label: string): string => tokenize(label).join(' ');

const distanceAtMostOne = (a: string, b: string): boolean => {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (a.length < b.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
};

interface Reserved {
  label: string;
  kind: 'field' | 'document';
  /** Whole-name matches (after normalising) */
  exact?: string[];
  /** The name conflicts if it contains all words of any of these phrases */
  has?: string[];
}

// Built-in fields on the enrollment forms (always-on and the "Mandatory Form Fields" list)
// and the document catalog (client/src/lib/enrollmentDocs.ts).
const RESERVED: Reserved[] = [
  { label: 'Name', kind: 'field', exact: ['name', 'full name', 'student name', 'candidate name', 'applicant name'] },
  { label: 'Phone', kind: 'field', exact: ['phone', 'phone number', 'contact', 'contact number', 'whatsapp', 'whatsapp number'] },
  { label: 'Email Address', kind: 'field', has: ['email'], exact: ['mail'] },
  { label: 'Date of Birth', kind: 'field', has: ['dob'] },
  { label: 'Home Address', kind: 'field', exact: ['address', 'home address', 'residential address', 'permanent address', 'postal address', 'current address'] },
  { label: 'Pincode', kind: 'field', has: ['pincode'] },
  { label: 'Alt. Phone', kind: 'field', has: ['alternate phone', 'alternate contact'] },
  { label: 'Gender', kind: 'field', exact: ['gender', 'sex'] },
  { label: 'Religion', kind: 'field', has: ['religion'] },
  { label: 'Caste', kind: 'field', has: ['caste'] },
  { label: "Father's Name", kind: 'field', exact: ['father'], has: ['father name'] },
  { label: "Father's Phone", kind: 'field', has: ['father phone', 'father contact'] },
  { label: "Mother's Name", kind: 'field', exact: ['mother'], has: ['mother name'] },
  { label: "Mother's Phone", kind: 'field', has: ['mother phone', 'mother contact'] },
  { label: 'Student Photo', kind: 'field', has: ['photo', 'photograph'], exact: ['picture', 'image', 'passport size photo'] },
  { label: 'Specialisation', kind: 'field', has: ['specialisation'] },
  { label: 'Enrollment Number', kind: 'field', exact: ['enrollment number', 'enrollment no', 'enrolment number', 'enrolment no', 'admission number', 'admission no', 'admission date'] },
  { label: 'Aadhaar Card', kind: 'document', has: ['aadhaar'] },
  { label: 'Passport', kind: 'document', has: ['passport'] },
  { label: 'Birth Certificate', kind: 'document', has: ['birth certificate'] },
  { label: '10th / SSLC Certificate', kind: 'document', has: ['10th', 'tenth', 'sslc'] },
  { label: '12th / Plus Two Certificate', kind: 'document', has: ['12th', 'twelfth', 'plustwo', 'hsc'] },
  { label: 'UG Certificate / Transcript', kind: 'document', has: ['ug', 'undergraduate'] },
  { label: 'PG Certificate / Transcript', kind: 'document', has: ['pg', 'postgraduate'] },
  { label: 'Degree Certificate', kind: 'document', has: ['degree'] },
  { label: 'LOR (Letter of Recommendation)', kind: 'document', has: ['lor', 'letter recommendation'] },
  { label: 'SOP (Statement of Purpose)', kind: 'document', has: ['sop', 'statement purpose'] },
  { label: 'MOI / Language Certificate', kind: 'document', has: ['moi', 'language certificate'] },
  { label: 'CV', kind: 'document', has: ['cv', 'resume'] },
  { label: 'GMAT / German Certificate', kind: 'document', has: ['gmat'] },
  { label: 'Transfer Certificate', kind: 'document', has: ['transfer certificate', 'tc', 'migration', 'affidavit'] },
  { label: 'Other documents', kind: 'document', exact: ['other', 'others', 'other certificates', 'other documents', 'documents', 'document'] },
];

const phraseTokens = (p: string) => tokenize(p);
const containsAll = (tokens: string[], phrase: string[]) => phrase.length > 0 && phrase.every(w => tokens.includes(w));

/** The built-in field or document this name repeats, if any */
export const findReservedConflict = (label: string): { label: string; kind: 'field' | 'document' } | null => {
  const tokens = tokenize(label);
  if (tokens.length === 0) return null;
  const whole = tokens.join(' ');
  const compact = tokens.join('');
  for (const r of RESERVED) {
    for (const e of r.exact || []) {
      const et = phraseTokens(e).join(' ');
      if (whole === et) return r;
      // one-letter slip in a longer name ("Aadhar Crd")
      if (et.replace(/ /g, '').length >= 6 && distanceAtMostOne(compact, et.replace(/ /g, ''))) return r;
    }
    for (const h of r.has || []) {
      const ht = phraseTokens(h);
      if (containsAll(tokens, ht)) return r;
      if (ht.length === 1 && ht[0].length >= 5 && tokens.some(t => distanceAtMostOne(t, ht[0]))) return r;
    }
    // the label of the reserved entry itself, typed slightly differently
    const rl = phraseTokens(r.label).join('');
    if (rl.length >= 6 && distanceAtMostOne(compact, rl)) return r;
  }
  return null;
};

/** True when two custom names mean the same thing (case, spacing, punctuation, word order, one-letter slips) */
export const sameCustomName = (a: string, b: string): boolean => {
  const ta = tokenize(a), tb = tokenize(b);
  if (!ta.length || !tb.length) return false;
  const ja = ta.join(''), jb = tb.join('');
  if (ja === jb) return true;
  if ([...ta].sort().join(' ') === [...tb].sort().join(' ')) return true;
  return ja.length >= 6 && distanceAtMostOne(ja, jb);
};


/** Why this name can't be used, or null when it is fine. `others` are the university's other custom fields. */
export const customNameProblem = (label: string, others: { label: string }[]): string | null => {
  const clean = label.replace(/\s+/g, ' ').trim();
  if (clean.length < 2) return 'Name must be at least 2 characters';
  if (clean.length > MAX_LABEL) return `Name must be at most ${MAX_LABEL} characters`;
  if (!/[\p{L}\p{N}]/u.test(clean)) return 'Name needs letters or numbers';
  const hit = findReservedConflict(clean);
  if (hit) {
    return hit.kind === 'document'
      ? `"${hit.label}" already exists as a document. Turn it on under Documents instead.`
      : `"${hit.label}" is already a built-in field. Use that one instead.`;
  }
  const dup = others.find(o => o.label.trim() && sameCustomName(clean, o.label));
  return dup ? `Already used by the custom field "${dup.label}"` : null;
};

/** Answers a form holds while it is being filled: key -> text typed */
export type CustomAnswers = Record<string, string>;

/** Mirror of the server's answer rules so the form can stop before sending. Returns the first problem per field. */
export const customAnswerProblems = (defs: CustomFieldDefinition[], answers: CustomAnswers): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const d of defs) {
    if (d.active === false) continue;
    const raw = (answers[d.key] ?? '').trim();
    if (!raw) { if (d.required) out[d.key] = `${d.label} is required`; continue; }
    if (d.type === 'file') {
      // the form holds the uploaded file's path; nothing more to check here
    } else if (d.type === 'text') {
      if (raw.length > (d.maxLength || 200)) out[d.key] = `At most ${d.maxLength || 200} characters`;
    } else {
      if (!/^-?\d+(\.\d+)?$/.test(raw)) { out[d.key] = 'Enter a number (digits only)'; continue; }
      const n = Number(raw);
      if (d.integerOnly && !Number.isInteger(n)) out[d.key] = 'Enter a whole number';
      else if (d.min !== undefined && n < d.min) out[d.key] = `Must be at least ${d.min}`;
      else if (d.max !== undefined && n > d.max) out[d.key] = `Must be at most ${d.max}`;
    }
  }
  return out;
};

export const readCustomFields = (config: unknown): CustomFieldDefinition[] => {
  let c: any = config;
  if (typeof c === 'string') { try { c = JSON.parse(c); } catch { c = null; } }
  return Array.isArray(c?.customFields) ? c.customFields : [];
};

/** Stored answers as label/value rows for read-only screens (the label is the one the answer was given under) */
export const customAnswerRows = (stored: unknown): { key: string; label: string; value: string; type: CustomFieldType }[] => {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return [];
  return Object.entries(stored as Record<string, any>)
    .filter(([, a]) => a && a.value !== undefined && a.value !== null && String(a.value).trim() !== '')
    .map(([key, a]) => ({ key, label: String(a.label || 'Additional detail'), value: String(a.value), type: (a.type === 'number' || a.type === 'file' ? a.type : 'text') as CustomFieldType }));
};
