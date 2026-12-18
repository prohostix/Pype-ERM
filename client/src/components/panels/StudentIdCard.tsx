import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import { jsPDF } from 'jspdf';
import { Download, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import api from '@/lib/api';
import { paletteFromLogo, type CardPalette } from '@/lib/idCardColors';

// CR80 card (54 x 85.6 mm), portrait, at 300 dpi
const W = 638;
const H = 1011;
const DARK = '#0b1d14';
const GREY = '#64748b';
const LINE = '#e2e8f0';
// Used when the logo has no colour to pick up
const NEUTRAL: CardPalette = { main: '#475569', dark: DARK, tint: '#ffffff', line: LINE };
const FONT = 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif';

interface Card {
  cardNo: string;
  validUntil: string | null;
  university: { name: string; logo?: string | null; address?: string | null; contact?: string | null };
  student: { name: string; photo: string; dob?: string | null; phone?: string | null; enrollmentNo?: string | null };
  program: { name?: string; specialisation?: string | null; session?: string | null; duration?: number | null };
}

const loadImage = (path?: string | null) => new Promise<HTMLImageElement | null>((resolve) => {
  if (!path) return resolve(null);
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => resolve(img);
  img.onerror = () => resolve(null);
  img.src = api.getFileUrl(path);
});

/** Draws wrapped text and returns the y below it */
const text = (ctx: CanvasRenderingContext2D, value: string, x: number, y: number, size: number,
  { weight = 400, color = DARK, width = W - 80, lines = 2 } = {}) => {
  ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.fillStyle = color;
  const rows: string[] = [];
  for (const word of value.split(/\s+/).filter(Boolean)) {
    const joined = rows.length ? `${rows[rows.length - 1]} ${word}` : word;
    if (rows.length && ctx.measureText(joined).width <= width) rows[rows.length - 1] = joined;
    else rows.push(word);
  }
  const shown = rows.slice(0, lines);
  if (rows.length > lines) shown[lines - 1] += '…';
  shown.forEach((row, i) => ctx.fillText(row, x, y + i * size * 1.25, width));
  return y + shown.length * size * 1.25;
};

const newSide = (background: string) => {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, W, H);
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  return { canvas, ctx };
};

/** The logo, large and faint, behind everything. Multiply makes a white box around the logo vanish. */
const watermark = (ctx: CanvasRenderingContext2D, logo: HTMLImageElement) => {
  const scale = Math.min((W * 0.95) / logo.width, 520 / logo.height);
  const w = logo.width * scale;
  const h = logo.height * scale;
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = 0.07;
  // Tilted up to the right, about the exact centre of the card
  ctx.translate(W / 2, H / 2);
  ctx.rotate((-45 * Math.PI) / 180);
  ctx.drawImage(logo, -w / 2, -h / 2, w, h);
  ctx.restore();
};

const day = (value?: string | null) => (value ? format(new Date(value), 'dd MMM yyyy') : '—');

async function drawCard({ university, student, program, cardNo, validUntil }: Card) {
  const [logo, photo] = await Promise.all([loadImage(university.logo), loadImage(student.photo)]);
  if (!photo) throw new Error('The student photo could not be loaded. Upload it again as a JPG or PNG.');

  const colors = (logo && paletteFromLogo(logo)) || NEUTRAL;
  const front = newSide(colors.tint);
  let { ctx } = front;
  if (logo) watermark(ctx, logo);
  // Header panel stays white so the logo reads on any colour
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, 285);
  ctx.fillStyle = colors.main;
  ctx.fillRect(0, 285, W, 10);
  if (logo) {
    // Fits a box of 580 x 165, so wide logos get much larger than before
    const scale = Math.min(580 / logo.width, 165 / logo.height);
    ctx.drawImage(logo, W / 2 - (logo.width * scale) / 2, 95 - (logo.height * scale) / 2, logo.width * scale, logo.height * scale);
  }
  text(ctx, university.name, W / 2, logo ? 186 : 90, 34, { weight: 700 });

  // Photo, cropped to fill the frame
  const box = { x: W / 2 - 140, y: 310, w: 280, h: 340 };
  const scale = Math.max(box.w / photo.width, box.h / photo.height);
  const sw = box.w / scale;
  const sh = box.h / scale;
  ctx.drawImage(photo, (photo.width - sw) / 2, (photo.height - sh) / 2, sw, sh, box.x, box.y, box.w, box.h);
  ctx.strokeStyle = colors.main;
  ctx.lineWidth = 6;
  ctx.strokeRect(box.x, box.y, box.w, box.h);

  let y = text(ctx, student.name, W / 2, 662, 38, { weight: 700 });
  y = text(ctx, [program.name, program.specialisation].filter(Boolean).join(' - '), W / 2, y + 8, 25, { color: GREY });
  y = text(ctx, `ID No: ${cardNo}`, W / 2, y + 14, 28, { weight: 700 });
  if (student.enrollmentNo) text(ctx, `Enrollment No: ${student.enrollmentNo}`, W / 2, y + 4, 23);
  ctx.fillStyle = colors.main;
  ctx.fillRect(0, H - 70, W, 70);
  text(ctx, 'STUDENT ID CARD', W / 2, H - 47, 24, { weight: 700, color: '#ffffff' });

  const back = newSide(colors.tint);
  ctx = back.ctx;
  if (logo) watermark(ctx, logo);
  ctx.fillStyle = colors.main;
  ctx.fillRect(0, 0, W, 16);
  ctx.textAlign = 'left';
  y = 70;
  const row = (label: string, value: string) => {
    y = text(ctx, label.toUpperCase(), 40, y, 20, { weight: 700, color: GREY });
    y = text(ctx, value, 40, y + 2, 28) + 20;
  };
  row('Program', program.name || '—');
  if (program.specialisation) row('Specialisation', program.specialisation);
  if (program.session) row('Session', program.session);
  if (program.duration) row('Duration', `${program.duration} months`);
  row('Date of birth', day(student.dob));
  row('Phone', student.phone || '—');
  row('Valid until', day(validUntil));

  ctx.fillStyle = colors.main;
  ctx.fillRect(40, 780, W - 80, 3);
  y = text(ctx, university.name, 40, 805, 26, { weight: 700 });
  if (university.address) y = text(ctx, university.address, 40, y + 6, 22, { color: GREY, lines: 3 });
  if (university.contact) text(ctx, university.contact, 40, y + 6, 22, { color: GREY });

  return [front.canvas.toDataURL('image/png'), back.canvas.toDataURL('image/png')];
}

export function StudentIdCard({ studentId }: { studentId: string }) {
  const [card, setCard] = useState<Card | null>(null);
  const [sides, setSides] = useState<string[]>([]);
  const [message, setMessage] = useState('Loading ID card…');

  useEffect(() => {
    let current = true;
    setCard(null);
    setSides([]);
    setMessage('Loading ID card…');
    (async () => {
      try {
        const { data } = (await api.get(`/students/${studentId}/id-card`)).data;
        if (!data.available) {
          if (current) setMessage(data.reason);
          return;
        }
        const drawn = await drawCard(data.card);
        if (!current) return;
        setCard(data.card);
        setSides(drawn);
      } catch (err: any) {
        if (current) setMessage(err.response?.data?.message || err.message || 'Failed to load the ID card');
      }
    })();
    return () => { current = false; };
  }, [studentId]);

  const pdf = () => {
    const doc = new jsPDF({ unit: 'mm', format: [54, 85.6] });
    sides.forEach((side, i) => {
      if (i) doc.addPage();
      doc.addImage(side, 'PNG', 0, 0, 54, 85.6);
    });
    return doc;
  };

  const print = () => {
    const doc = pdf();
    doc.autoPrint();
    if (!window.open(doc.output('bloburl'), '_blank')) toast.error('Allow pop-ups to print the card');
  };

  if (!card) return <p className="py-10 text-center text-sm text-slate-500">{message}</p>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap justify-center gap-4">
        {sides.map((side, i) => (
          <img key={i} src={side} alt={`ID card ${i ? 'back' : 'front'}`} className="w-60 rounded-xl border shadow-sm" />
        ))}
      </div>
      <div className="flex justify-center gap-2">
        <Button onClick={() => pdf().save(`id-card-${card.cardNo}.pdf`)}><Download className="w-4 h-4" /> Download PDF</Button>
        <Button variant="outline" onClick={print}><Printer className="w-4 h-4" /> Print</Button>
      </div>
    </div>
  );
}
