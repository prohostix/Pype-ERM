import { inflateSync } from 'zlib';
import { resolveLogoUrl } from './emailTemplate.js';

const round = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

export interface FeeSummary {
  originalFee: number;
  discount: number;
  netFee: number;
  /** Money received with the admission itself */
  initialPayment: number;
  /** Everything received after the admission payment */
  additionalPaid: number;
  totalPaid: number;
  balance: number;
  /** Paid beyond the net fee, if any */
  overpaid: number;
  discountReason: string | null;
}

/**
 * The one place that works out the fee lines on a student receipt, so the screen, the PDF and the
 * emailed copy always agree. The discount is taken off the original fee; every payment, the first
 * one included, then reduces the balance.
 */
export const buildFeeSummary = (p: {
  originalFee: number;
  discount?: number | null;
  initialPayment?: number | null;
  totalPaid: number;
  discountReason?: string | null;
}): FeeSummary => {
  const originalFee = round(Math.max(0, p.originalFee));
  const discount = round(Math.min(Math.max(0, Number(p.discount) || 0), originalFee));
  const netFee = round(originalFee - discount);
  const totalPaid = round(Math.max(0, p.totalPaid));
  // The initial payment is part of the total, never more than it
  const initialPayment = round(Math.min(Math.max(0, Number(p.initialPayment) || 0), totalPaid));
  return {
    originalFee, discount, netFee, initialPayment,
    additionalPaid: round(totalPaid - initialPayment),
    totalPaid,
    balance: round(Math.max(0, netFee - totalPaid)),
    overpaid: round(Math.max(0, totalPaid - netFee)),
    discountReason: p.discountReason || null,
  };
};

/** Authorised signatory shown on receipts. Stored in the organization's metadata. */
export const orgSignature = (org: { metadata?: unknown } | null | undefined) => {
  const meta: any = (org?.metadata as any) || {};
  return {
    url: typeof meta.signatureUrl === 'string' && meta.signatureUrl ? meta.signatureUrl : null,
    name: typeof meta.signatoryName === 'string' && meta.signatoryName.trim() ? meta.signatoryName.trim() : null,
  };
};

/**
 * pdfkit decodes PNGs asynchronously, so a damaged file would throw outside any try/catch and take the
 * server down. Check the pixel data inflates cleanly before handing it over.
 */
const isSafePng = (buf: Buffer): boolean => {
  try {
    let pos = 8;
    const idat: Buffer[] = [];
    let sawHeader = false;
    while (pos + 12 <= buf.length) {
      const len = buf.readUInt32BE(pos);
      const type = buf.toString('ascii', pos + 4, pos + 8);
      if (pos + 12 + len > buf.length) return false;
      if (type === 'IHDR') sawHeader = true;
      if (type === 'IDAT') idat.push(buf.subarray(pos + 8, pos + 8 + len));
      if (type === 'IEND') break;
      pos += 12 + len;
    }
    if (!sawHeader || !idat.length) return false;
    inflateSync(Buffer.concat(idat));
    return true;
  } catch {
    return false;
  }
};

/** Downloads a logo or signature for the PDF. Returns null on any failure so a receipt never fails over an image. */
export const fetchImageBuffer = async (path?: string | null): Promise<Buffer | null> => {
  const url = resolveLogoUrl(path);
  if (!url) return null;
  try {
    let buf: Buffer;
    if (url.startsWith('data:image/')) {
      buf = Buffer.from(url.split(',')[1] || '', 'base64');
    } else {
      const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
      if (!res.ok) return null;
      buf = Buffer.from(await res.arrayBuffer());
    }
    // pdfkit reads PNG and JPEG only
    const isPng = buf.subarray(0, 4).toString('hex') === '89504e47';
    const isJpg = buf.subarray(0, 2).toString('hex') === 'ffd8';
    if (buf.length > 3 * 1024 * 1024) return null;
    return (isPng && isSafePng(buf)) || isJpg ? buf : null;
  } catch {
    return null;
  }
};
