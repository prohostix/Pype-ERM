import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { describeAction, fieldName, statCard } from '@/lib/autoGuide';

// Hover hints for the whole app: explains the button, tab, column, field or figure under the mouse.
// Anything that already has its own hint (title or CardHint) is left alone.
const hintFor = (start: Element): { el: Element; text: string } | null => {
  if (!start.closest('[data-page-content], [role="dialog"]')) return null;
  if (start.closest('[title], [data-slot="tooltip-trigger"], [aria-label="Page demo"], [data-slot="sheet-content"]')) return null;

  const field = start.closest<HTMLElement>('input, textarea, select, [role="combobox"]');
  if (field) {
    const name = fieldName(field);
    return name ? { el: field, text: `${name}: ${field.tagName === 'SELECT' || field.getAttribute('role') === 'combobox' ? 'pick an option.' : 'enter it here.'}` } : null;
  }
  const column = start.closest('th');
  if (column?.textContent?.trim()) return { el: column, text: `Column: ${column.textContent.trim()}.` };

  const stat = statCard(start);
  if (stat) return { el: stat.card, text: `${stat.label}: ${stat.value} right now.` };

  const control = start.closest<HTMLElement>('button, a[href], [role="tab"]');
  if (!control) return null;
  const name = (control.getAttribute('aria-label') || control.textContent || '').replace(/\s+/g, ' ').trim();
  if (!name || name.length > 50) return null;
  return { el: control, text: control.getAttribute('role') === 'tab' ? `Show the ${name.replace(/\s*\(?\d+\)?$/, '')} section.` : describeAction(name) };
};

export function AutoHints() {
  const [hint, setHint] = useState<{ text: string; top: number; left: number; above: boolean } | null>(null);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let current: Element | null = null;
    const hide = () => {
      clearTimeout(timer);
      current = null;
      setHint(null);
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const found = hintFor(e.target as Element);
      if (!found) return hide();
      if (found.el === current) return;
      hide();
      current = found.el;
      timer = setTimeout(() => {
        const r = found.el.getBoundingClientRect();
        const above = r.bottom + 80 > window.innerHeight;
        setHint({ text: found.text, above, top: above ? r.top - 8 : r.bottom + 8, left: Math.min(Math.max(r.left + r.width / 2, 140), window.innerWidth - 140) });
      }, 500);
    };
    document.addEventListener('pointerover', over);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('keydown', hide, true);
    window.addEventListener('scroll', hide, true);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointerover', over);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('keydown', hide, true);
      window.removeEventListener('scroll', hide, true);
    };
  }, []);

  return hint && createPortal(
    <div
      role="tooltip"
      className="fixed z-[90] max-w-64 -translate-x-1/2 rounded-md bg-slate-900 px-3 py-1.5 text-xs leading-relaxed text-white shadow-lg pointer-events-none"
      style={{ top: hint.top, left: hint.left, transform: hint.above ? 'translate(-50%, -100%)' : 'translateX(-50%)' }}
    >
      {hint.text}
    </div>,
    document.body,
  );
}
