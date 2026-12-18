export interface CardPalette { main: string; dark: string; tint: string; line: string }

const mix = (rgb: number[], to: number, amount: number) => rgb.map((c) => Math.round(c + (to - c) * amount));
const hex = (rgb: number[]) => `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
const luminance = ([r, g, b]: number[]) => (0.299 * r + 0.587 * g + 0.114 * b) / 255;

/** The logo's main colour (ignoring white, grey and transparent), and the shades the ID card is built from. Null when the logo has no colour. */
export function paletteFromLogo(img: HTMLImageElement): CardPalette | null {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  const scale = Math.min(size / img.width, size / img.height);
  ctx.drawImage(img, 0, 0, img.width * scale, img.height * scale);
  let pixels: Uint8ClampedArray;
  try {
    pixels = ctx.getImageData(0, 0, size, size).data;
  } catch {
    return null;
  }

  const buckets = new Map<string, { n: number; sum: number[] }>();
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b, a] = [pixels[i], pixels[i + 1], pixels[i + 2], pixels[i + 3]];
    if (a < 128) continue;
    if (Math.max(r, g, b) - Math.min(r, g, b) < 40) continue; // white, grey or black
    const key = `${r >> 5}-${g >> 5}-${b >> 5}`;
    const bucket = buckets.get(key) || { n: 0, sum: [0, 0, 0] };
    bucket.n++;
    bucket.sum[0] += r; bucket.sum[1] += g; bucket.sum[2] += b;
    buckets.set(key, bucket);
  }
  let best: { n: number; sum: number[] } | null = null;
  for (const bucket of buckets.values()) if (!best || bucket.n > best.n) best = bucket;
  if (!best || best.n < 12) return null;

  let main = best.sum.map((c) => Math.round(c / best!.n));
  // A pale colour would not read on white text or lines
  while (luminance(main) > 0.55) main = mix(main, 0, 0.15);
  return {
    main: hex(main),
    dark: hex(mix(main, 0, 0.45)),
    tint: hex(mix(main, 255, 0.94)),
    line: hex(mix(main, 255, 0.75)),
  };
}
