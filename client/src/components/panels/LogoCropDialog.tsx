import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

// Manual crop for a logo before it is uploaded. The box is kept as fractions (0 to 1) of the image,
// so it stays correct whatever size the image is shown at.

type Box = { x: number; y: number; w: number; h: number };
type Mode = 'move' | 'nw' | 'ne' | 'sw' | 'se';

const FULL: Box = { x: 0, y: 0, w: 1, h: 1 };
const MIN = 0.05;
const MAX_WIDTH = 600;
const MAX_HEIGHT = 150;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

function change(box: Box, mode: Mode, dx: number, dy: number): Box {
  if (mode === 'move') return { ...box, x: clamp(box.x + dx, 0, 1 - box.w), y: clamp(box.y + dy, 0, 1 - box.h) };
  let left = box.x, top = box.y, right = box.x + box.w, bottom = box.y + box.h;
  if (mode.includes('w')) left = clamp(left + dx, 0, right - MIN);
  if (mode.includes('e')) right = clamp(right + dx, left + MIN, 1);
  if (mode.includes('n')) top = clamp(top + dy, 0, bottom - MIN);
  if (mode.includes('s')) bottom = clamp(bottom + dy, top + MIN, 1);
  return { x: left, y: top, w: right - left, h: bottom - top };
}

/** Draws the cropped part onto the canvas, shrunk to fit the logo size limit. */
function draw(canvas: HTMLCanvasElement, img: HTMLImageElement, box: Box) {
  const sw = box.w * img.naturalWidth;
  const sh = box.h * img.naturalHeight;
  const ratio = Math.min(1, MAX_WIDTH / sw, MAX_HEIGHT / sh);
  canvas.width = Math.max(1, Math.round(sw * ratio));
  canvas.height = Math.max(1, Math.round(sh * ratio));
  const ctx = canvas.getContext('2d');
  if (!ctx) return false;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, box.x * img.naturalWidth, box.y * img.naturalHeight, sw, sh, 0, 0, canvas.width, canvas.height);
  return true;
}

const HANDLES: [Mode, string][] = [
  ['nw', 'left-0 top-0 cursor-nwse-resize'],
  ['ne', 'right-0 top-0 cursor-nesw-resize'],
  ['sw', 'left-0 bottom-0 cursor-nesw-resize'],
  ['se', 'right-0 bottom-0 cursor-nwse-resize'],
];

export function LogoCropDialog({ file, onCancel, onDone }: { file: File | null; onCancel: () => void; onDone: (cropped: File) => void }) {
  const [src, setSrc] = useState('');
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [failed, setFailed] = useState(false);
  const [box, setBox] = useState<Box>(FULL);
  const areaRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLCanvasElement | null>(null);
  const drag = useRef<{ mode: Mode; px: number; py: number; box: Box } | null>(null);

  useEffect(() => {
    setImg(null);
    setFailed(false);
    setBox(FULL);
    if (!file) return;
    const url = URL.createObjectURL(file);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (img && previewRef.current) draw(previewRef.current, img, box);
  }, [img, box]);

  const start = (mode: Mode) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    areaRef.current?.setPointerCapture(e.pointerId);
    drag.current = { mode, px: e.clientX, py: e.clientY, box };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    const area = areaRef.current?.getBoundingClientRect();
    if (!d || !area) return;
    setBox(change(d.box, d.mode, (e.clientX - d.px) / area.width, (e.clientY - d.py) / area.height));
  };
  const stop = () => { drag.current = null; };

  // Arrow keys move the box; with Shift they resize it
  const onKey = (e: React.KeyboardEvent) => {
    const step: Record<string, [number, number]> = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] };
    const d = step[e.key];
    if (!d) return;
    e.preventDefault();
    setBox((b) => change(b, e.shiftKey ? 'se' : 'move', d[0], d[1]));
  };

  const apply = () => {
    if (!file || !img) return;
    const canvas = document.createElement('canvas');
    if (!draw(canvas, img, box)) return;
    // WebP keeps transparency. A browser that cannot write WebP returns PNG, so the name follows the result.
    const wanted = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp';
    canvas.toBlob((blob) => {
      if (!blob) return;
      const ext = blob.type === 'image/jpeg' ? 'jpg' : blob.type.split('/')[1];
      onDone(new File([blob], `${file.name.replace(/\.[^/.]+$/, '')}.${ext}`, { type: blob.type, lastModified: Date.now() }));
    }, wanted, 0.92);
  };

  return (
    <Dialog open={!!file} onOpenChange={(open) => { if (!open) onCancel(); }}>
      <DialogContent className="w-[95vw] sm:max-w-xl max-h-[92vh] overflow-y-auto rounded-3xl bg-white text-slate-900">
        <DialogHeader className="text-left">
          <DialogTitle className="text-xl font-semibold">Crop logo</DialogTitle>
          <DialogDescription>Drag the box to move it, or drag a corner to resize it. Cut away any empty space around the logo.</DialogDescription>
        </DialogHeader>

        <div className="flex justify-center rounded-2xl bg-[#f4f6f3] p-4">
          {failed ? (
            <p className="text-sm text-red-600 py-8">This file could not be opened as an image.</p>
          ) : (
            <div
              ref={areaRef}
              onPointerMove={move}
              onPointerUp={stop}
              onPointerCancel={stop}
              className="relative inline-block overflow-hidden select-none touch-none"
              style={{ background: 'repeating-conic-gradient(#e2e8f0 0% 25%, #fff 0% 50%) 0 0 / 16px 16px' }}
            >
              {src && (
                <img
                  src={src}
                  alt="Logo to crop"
                  draggable={false}
                  onLoad={(e) => (e.currentTarget.naturalWidth ? setImg(e.currentTarget) : setFailed(true))}
                  onError={() => setFailed(true)}
                  className="block max-w-full max-h-[45vh] min-w-[240px] object-contain"
                />
              )}
              {img && (
                <div
                  tabIndex={0}
                  role="group"
                  aria-label="Crop area. Arrow keys move it, Shift and arrow keys resize it."
                  onPointerDown={start('move')}
                  onKeyDown={onKey}
                  className="absolute cursor-move border-2 border-[#54b947] outline-none focus-visible:border-[#0b1d14]"
                  style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%`, boxShadow: '0 0 0 9999px rgba(11,29,20,0.55)' }}
                >
                  {HANDLES.map(([mode, position]) => (
                    <span key={mode} onPointerDown={start(mode)} className={`absolute w-5 h-5 rounded-md border-2 border-white bg-[#54b947] ${position}`} />
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div>
          <p className="text-xs font-semibold text-slate-600 mb-2">How it will look in the sidebar</p>
          <div className="flex h-16 w-full max-w-[260px] items-center rounded-2xl bg-[#0b1d14] px-5">
            <canvas ref={previewRef} className="max-h-10 max-w-full w-auto h-auto" />
          </div>
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
          <Button type="button" variant="ghost" className="rounded-full" onClick={() => setBox(FULL)}>Reset</Button>
          <div className="flex flex-col-reverse sm:flex-row gap-2">
            <Button type="button" variant="outline" className="h-11 px-6 rounded-full" onClick={onCancel}>Cancel</Button>
            <Button type="button" className="h-11 px-6 rounded-full bg-[#8ae47e] hover:bg-[#7bd96f] text-[#0b1d14] font-semibold" onClick={apply} disabled={!img}>Crop and upload</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
