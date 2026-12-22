import sharp from 'sharp';
import crypto from 'crypto';

// Burns a footer strip into a punch selfie so it cannot be reused or passed off as another punch.
// Everything in the strip comes from the server (time, user), never from the client.

export interface StampInfo {
  employeeName: string;
  employeeId: string;
  type: 'in' | 'out';
  at: Date;
  timezone: string;
  address?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  offline?: { syncedAt: Date };
}

const MAX_BYTES = 8 * 1024 * 1024;

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

function formatLocal(d: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hourCycle: 'h23',
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(d);
  const g = (t: string) => parts.find(p => p.type === t)?.value ?? '';
  return `${g('day')} ${g('month')} ${g('year')}, ${g('hour')}:${g('minute')}:${g('second')}`;
}

/** Short code printed on the strip: HMAC of who, when, which punch and the original photo. */
export function stampReference(info: StampInfo, photoHash: string): string {
  const secret = process.env.JWT_SECRET || process.env.STAMP_SECRET || 'pype-stamp';
  return crypto
    .createHmac('sha256', secret)
    .update(`${info.employeeId}|${info.type}|${info.at.toISOString()}|${photoHash}`)
    .digest('hex')
    .slice(0, 8)
    .toUpperCase();
}

export async function stampPunchPhoto(dataUrl: string, info: StampInfo): Promise<Buffer> {
  const base64 = String(dataUrl).replace(/^data:image\/[\w+.-]+;base64,/, '');
  const input = Buffer.from(base64, 'base64');
  if (!input.length || input.length > MAX_BYTES) throw new Error('Invalid photo size');

  // Re-encode: rejects non-images, applies orientation, and drops EXIF/metadata.
  const base = sharp(input, { failOn: 'error' }).rotate();
  const meta = await base.metadata();
  const width = Math.min(meta.width || 640, 1280);
  const resized = await base.resize({ width, withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
  const rMeta = await sharp(resized).metadata();
  const w = rMeta.width || width;
  const h = rMeta.height || 480;

  const photoHash = crypto.createHash('sha256').update(input).digest('hex');
  const ref = stampReference(info, photoHash);

  const font = Math.max(12, Math.round(w / 36));
  const pad = Math.round(font * 0.6);
  const line = Math.round(font * 1.35);
  const loc = info.address
    ? info.address
    : info.latitude != null && info.longitude != null
      ? `${info.latitude.toFixed(5)}, ${info.longitude.toFixed(5)}`
      : 'Location not captured';

  const lines = [
    `${info.type === 'in' ? 'PUNCH IN' : 'PUNCH OUT'}  |  ${formatLocal(info.at, info.timezone)}  (${info.timezone})`,
    `${info.employeeName}  |  ID ${info.employeeId.slice(0, 8)}  |  Ref ${ref}`,
    clip(loc, Math.floor(w / (font * 0.55))),
  ];
  if (info.offline) {
    lines.push(`OFFLINE punch, synced ${formatLocal(info.offline.syncedAt, info.timezone)} - flagged for review`);
  }

  const stripH = pad * 2 + line * lines.length;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${stripH}">
  <rect width="${w}" height="${stripH}" fill="#000" fill-opacity="0.72"/>
  ${lines
    .map(
      (t, i) =>
        `<text x="${pad}" y="${pad + line * i + font}" font-family="DejaVu Sans, Arial, Helvetica, sans-serif" font-size="${font}" font-weight="${i === 0 ? 700 : 400}" fill="${i === 3 ? '#ffd166' : '#fff'}">${esc(t)}</text>`,
    )
    .join('\n  ')}
</svg>`;

  // Extend the canvas downward so the strip never covers the face.
  return sharp(resized)
    .extend({ bottom: stripH, background: '#000' })
    .composite([{ input: Buffer.from(svg), top: h, left: 0 }])
    .jpeg({ quality: 88 })
    .toBuffer();
}
