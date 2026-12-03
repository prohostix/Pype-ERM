/**
 * Custom enrollment form fields (per university).
 *
 * A university's `enrollmentFormConfig.customFields` is a list of extra questions (text or number) that the
 * enrollment forms ask on top of the built-in fields and documents. The server is the source of truth:
 *  - `sanitizeCustomFieldDefinitions` validates the list when a university is saved (names must be unique and
 *    must not repeat a built-in field or document such as "Aadhaar Card").
 *  - `validateCustomFieldAnswers` validates what a student form sends.
 *
 * Keep client/src/lib/customFields.ts (the live name check in the admin form) in step with RESERVED below.
 */
import crypto from 'crypto';

export type CustomFieldType = 'text' | 'number' | 'file';

export interface CustomFieldDefinition {
  key: string;
  label: string;
  type: CustomFieldType;
  required: boolean;
  active: boolean;
  helpText?: string;
  maxLength?: number;      // text
  multiline?: boolean;     // text
  min?: number;            // number
  max?: number;            // number
  integerOnly?: boolean;   // number
  unit?: string;           // number
}

export interface CustomFieldAnswer { label: string; type: CustomFieldType; value: string | number }

/** A file answer is the path the upload endpoints return: /uploads/<generated name>.<ext> */
export const FILE_EXTENSIONS = ['pdf', 'jpg', 'jpeg', 'png'];
const FILE_PATH = /^\/uploads\/[A-Za-z0-9._-]{1,200}$/;
const isUploadedFilePath = (v: string) =>
  FILE_PATH.test(v) && !v.includes('..') && FILE_EXTENSIONS.includes(v.split('.').pop()!.toLowerCase());

export const MAX_CUSTOM_FIELDS = 20;
export const MIN_LABEL = 2;
export const MAX_LABEL = 60;
const DEFAULT_TEXT_MAX = 200;
const HARD_TEXT_MAX = 1000;
const NUMBER_LIMIT = 1e12;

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

// ---------------------------------------------------------------------------------------------------------------
// Definitions (saved on the university)
// ---------------------------------------------------------------------------------------------------------------

// Zero-width, bidi-override and control characters
const HIDDEN_CHARS = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁯﻿]/;
const cleanSingleLine = (s: unknown) => String(s ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
const newKey = () => `cf_${crypto.randomBytes(4).toString('hex')}`;

const toNumberOrUndef = (v: unknown, name: string, errors: string[]): number | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(String(v).trim());
  if (!Number.isFinite(n) || Math.abs(n) > NUMBER_LIMIT) { errors.push(`${name} must be a number between -${NUMBER_LIMIT} and ${NUMBER_LIMIT}`); return undefined; }
  return n;
};

/**
 * Validates and normalises the custom field list a university is saved with.
 * `previous` is what is stored today: existing keys are kept, a key's type can't change, and a field that
 * already has student answers can't be removed (deactivate it instead).
 */
export const sanitizeCustomFieldDefinitions = (
  input: unknown,
  previous: CustomFieldDefinition[] = [],
  keysWithAnswers: Set<string> = new Set(),
): { fields: CustomFieldDefinition[]; errors: string[] } => {
  const errors: string[] = [];
  if (input === undefined || input === null) return { fields: previous, errors };
  if (!Array.isArray(input)) return { fields: previous, errors: ['Custom fields must be a list'] };
  if (input.length > MAX_CUSTOM_FIELDS) errors.push(`A university can have at most ${MAX_CUSTOM_FIELDS} custom fields`);

  const prevByKey = new Map(previous.map(f => [f.key, f]));
  const out: CustomFieldDefinition[] = [];
  const usedKeys = new Set<string>();

  input.slice(0, MAX_CUSTOM_FIELDS).forEach((raw: any, index) => {
    const at = `Custom field ${index + 1}`;
    if (!raw || typeof raw !== 'object') { errors.push(`${at} is invalid`); return; }

    const rawLabel = String(raw.label ?? '');
    if (HIDDEN_CHARS.test(rawLabel)) { errors.push(`${at}: the name contains invisible or control characters`); return; }
    const label = cleanSingleLine(rawLabel);
    const shown = label || at;
    if (label.length < MIN_LABEL) { errors.push(`${at}: the name must be at least ${MIN_LABEL} characters`); return; }
    if (label.length > MAX_LABEL) { errors.push(`${shown}: the name must be at most ${MAX_LABEL} characters`); return; }
    if (!/[\p{L}\p{N}]/u.test(label)) { errors.push(`${shown}: the name needs letters or numbers`); return; }
    if (tokenize(label).length === 0) { errors.push(`${shown}: the name needs letters or numbers`); return; }

    const type = raw.type;
    if (type !== 'text' && type !== 'number' && type !== 'file') { errors.push(`${shown}: type must be text, number or file`); return; }

    // Keep the key of a field that already exists; the client never invents one
    let key = typeof raw.key === 'string' && prevByKey.has(raw.key) ? raw.key : '';
    if (!key) { do { key = newKey(); } while (usedKeys.has(key) || prevByKey.has(key)); }
    if (usedKeys.has(key)) { errors.push(`${shown}: duplicate field`); return; }
    usedKeys.add(key);

    const before = prevByKey.get(key);
    if (before && before.type !== type) {
      errors.push(`${shown}: the type of an existing field can't change. Deactivate it and add a new one.`);
      return;
    }

    const field: CustomFieldDefinition = {
      key, label, type,
      required: Boolean(raw.required),
      active: raw.active === false ? false : true,
    };
    const help = cleanSingleLine(raw.helpText);
    if (help) {
      if (help.length > 120 || HIDDEN_CHARS.test(help)) errors.push(`${shown}: help text must be plain text up to 120 characters`);
      else field.helpText = help;
    }

    if (type === 'text') {
      const max = toNumberOrUndef(raw.maxLength, `${shown}: maximum length`, errors);
      field.maxLength = max === undefined ? DEFAULT_TEXT_MAX : Math.floor(max);
      if (field.maxLength < 1 || field.maxLength > HARD_TEXT_MAX) errors.push(`${shown}: maximum length must be between 1 and ${HARD_TEXT_MAX}`);
      field.multiline = Boolean(raw.multiline);
    } else if (type === 'number') {
      const min = toNumberOrUndef(raw.min, `${shown}: minimum`, errors);
      const max = toNumberOrUndef(raw.max, `${shown}: maximum`, errors);
      if (min !== undefined && max !== undefined && min > max) errors.push(`${shown}: minimum can't be greater than maximum`);
      if (min !== undefined) field.min = min;
      if (max !== undefined) field.max = max;
      field.integerOnly = Boolean(raw.integerOnly);
      const unit = cleanSingleLine(raw.unit);
      if (unit) {
        if (unit.length > 12 || HIDDEN_CHARS.test(unit)) errors.push(`${shown}: unit must be up to 12 characters`);
        else field.unit = unit;
      }
    }
    out.push(field);
  });

  // Names: not a built-in field or document, and not another custom field (inactive ones count)
  out.forEach((f, i) => {
    const hit = findReservedConflict(f.label);
    if (hit) {
      errors.push(hit.kind === 'document'
        ? `"${f.label}" already exists as the document "${hit.label}". Turn it on under Documents instead.`
        : `"${f.label}" already exists as the built-in field "${hit.label}". Use that field instead.`);
    }
    for (let j = 0; j < i; j++) {
      if (sameCustomName(f.label, out[j].label)) {
        errors.push(`"${f.label}" repeats the custom field "${out[j].label}". Names must be unique.`);
        break;
      }
    }
  });

  // Removing a field that students already answered
  for (const prev of previous) {
    if (!usedKeys.has(prev.key) && keysWithAnswers.has(prev.key)) {
      errors.push(`"${prev.label}" already has student answers and can't be deleted. Deactivate it instead.`);
    }
  }

  return { fields: out, errors };
};

export const readCustomFieldDefinitions = (config: unknown): CustomFieldDefinition[] => {
  let c: any = config;
  if (typeof c === 'string') { try { c = JSON.parse(c); } catch { c = null; } }
  return Array.isArray(c?.customFields) ? (c.customFields as CustomFieldDefinition[]) : [];
};

// ---------------------------------------------------------------------------------------------------------------
// Answers (sent with a student form)
// ---------------------------------------------------------------------------------------------------------------

const NUMBER_PATTERN = /^-?\d+(\.\d+)?$/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f​-‏‪-‮⁠-⁯﻿]/g;

/**
 * Checks the answers against the university's active fields. Unknown keys are dropped. Each stored answer keeps
 * the label and type it was given under, so later edits to the field can't change old records.
 */
export const validateCustomFieldAnswers = (
  definitions: CustomFieldDefinition[],
  answers: unknown,
  { enforceRequired = true }: { enforceRequired?: boolean } = {},
): { answers: Record<string, CustomFieldAnswer>; errors: string[] } => {
  const errors: string[] = [];
  const clean: Record<string, CustomFieldAnswer> = {};
  const given: Record<string, unknown> = answers && typeof answers === 'object' && !Array.isArray(answers) ? (answers as any) : {};

  for (const def of definitions) {
    if (def.active === false) continue;
    const rawEntry = given[def.key];
    // The client sends either the bare value or { value }
    const raw = rawEntry && typeof rawEntry === 'object' ? (rawEntry as any).value : rawEntry;
    const empty = raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '');

    if (empty) {
      if (def.required && enforceRequired) errors.push(`${def.label} is required`);
      continue;
    }

    if (def.type === 'text') {
      if (typeof raw !== 'string') { errors.push(`${def.label} must be text`); continue; }
      let text = raw.normalize('NFC').replace(CONTROL, '');
      text = def.multiline ? text.replace(/\r\n/g, '\n').trim() : text.replace(/\s+/g, ' ').trim();
      if (!text) { if (def.required && enforceRequired) errors.push(`${def.label} is required`); continue; }
      const max = def.maxLength || DEFAULT_TEXT_MAX;
      if (text.length > max) { errors.push(`${def.label} must be at most ${max} characters`); continue; }
      clean[def.key] = { label: def.label, type: 'text', value: text };
    } else if (def.type === 'file') {
      if (typeof raw !== 'string' || !isUploadedFilePath(raw.trim())) { errors.push(`${def.label} must be an uploaded PDF, JPG or PNG file`); continue; }
      clean[def.key] = { label: def.label, type: 'file', value: raw.trim() };
    } else {
      const asText = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
      if (!NUMBER_PATTERN.test(asText)) { errors.push(`${def.label} must be a number`); continue; }
      const n = Number(asText);
      if (!Number.isFinite(n) || Math.abs(n) > NUMBER_LIMIT) { errors.push(`${def.label} is out of range`); continue; }
      if (def.integerOnly && !Number.isInteger(n)) { errors.push(`${def.label} must be a whole number`); continue; }
      if (def.min !== undefined && n < def.min) { errors.push(`${def.label} must be at least ${def.min}`); continue; }
      if (def.max !== undefined && n > def.max) { errors.push(`${def.label} must be at most ${def.max}`); continue; }
      clean[def.key] = { label: def.label, type: 'number', value: n };
    }
  }
  return { answers: clean, errors };
};

/**
 * An edit of a student's answers. Only fields present in `given` change; a field sent empty is cleared. Required
 * is not enforced (students enrolled before a field became mandatory must still save). Answers to fields that no
 * longer exist, or are hidden, are kept as they were.
 */
export const mergeCustomFieldAnswers = (
  definitions: CustomFieldDefinition[],
  existing: unknown,
  given: unknown,
): { answers: Record<string, CustomFieldAnswer>; errors: string[] } => {
  const merged: Record<string, CustomFieldAnswer> =
    existing && typeof existing === 'object' && !Array.isArray(existing) ? { ...(existing as any) } : {};
  const sent: Record<string, unknown> = given && typeof given === 'object' && !Array.isArray(given) ? (given as any) : {};
  const touched = definitions.filter(d => d.active !== false && d.key in sent);
  const { answers, errors } = validateCustomFieldAnswers(touched, sent, { enforceRequired: false });
  for (const d of touched) {
    if (answers[d.key]) merged[d.key] = answers[d.key];
    else if (!errors.some(e => e.startsWith(d.label))) delete merged[d.key];
  }
  return { answers: merged, errors };
};

/** The custom field definitions of a program's university (any organization member's program) */
export const loadUniversityCustomFields = async (
  prisma: any,
  universityId: string | null | undefined,
  organizationId: string,
): Promise<CustomFieldDefinition[]> => {
  if (!universityId) return [];
  const u = await prisma.university.findFirst({ where: { id: universityId, organizationId }, select: { enrollmentFormConfig: true } });
  return readCustomFieldDefinitions(u?.enrollmentFormConfig);
};
