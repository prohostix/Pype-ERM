import { useState, type ReactNode } from 'react';
import { MoreHorizontal, ChevronRight } from 'lucide-react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';

export interface NavTab { id: string; label: string; short?: string; icon: ReactNode; count?: number }

/**
 * Bottom tab bar for phones and tablets: the first tabs sit in the bar, the rest open from "More".
 * The bar keeps clear of the home indicator and the page leaves room for it (see `pb-24` on the page).
 */
export function MobileNav({ tabs, activeId, onSelect, maxInBar = 4 }: { tabs: NavTab[]; activeId: string; onSelect: (id: string) => void; maxInBar?: number }) {
  const [moreOpen, setMoreOpen] = useState(false);
  const inBar = tabs.length > maxInBar + 1 ? tabs.slice(0, maxInBar) : tabs;
  const overflow = tabs.length > maxInBar + 1 ? tabs.slice(maxInBar) : [];
  const overflowActive = overflow.some((t) => t.id === activeId);
  const moreCount = overflow.reduce((n, t) => n + (t.count || 0), 0);

  const Item = ({ active, onClick, icon, label, count }: { active: boolean; onClick: () => void; icon: ReactNode; label: string; count?: number }) => (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex-1 min-w-0 flex flex-col items-center justify-center gap-0.5 pt-1.5 pb-1 min-h-[56px] active:scale-95 transition-transform',
        active ? 'text-primary' : 'text-muted-foreground'
      )}
    >
      <span className="relative">
        <span className={cn('flex h-7 w-12 items-center justify-center rounded-full transition-colors', active && 'bg-primary/12')}>{icon}</span>
        {!!count && count > 0 && (
          <span className="absolute -top-0.5 right-1 min-w-4 h-4 px-1 bg-primary text-primary-foreground text-[9px] font-bold rounded-full flex items-center justify-center">
            {count > 9 ? '9+' : count}
          </span>
        )}
      </span>
      <span className={cn('text-[11px] leading-tight truncate max-w-full px-1', active ? 'font-semibold' : 'font-medium')}>{label}</span>
    </button>
  );

  return (
    <>
      <nav
        aria-label="Student portal"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-50 bg-background/95 backdrop-blur-md border-t border-border flex items-stretch px-1 safe-area-pb"
      >
        {inBar.map((t) => (
          <Item key={t.id} active={activeId === t.id} onClick={() => onSelect(t.id)} icon={t.icon} label={t.short || t.label.split(' ')[0]} count={t.count} />
        ))}
        {overflow.length > 0 && (
          <Item active={overflowActive} onClick={() => setMoreOpen(true)} icon={<MoreHorizontal className="w-5 h-5" />} label="More" count={moreCount} />
        )}
      </nav>

      <Sheet open={moreOpen} onOpenChange={setMoreOpen}>
        <SheetContent side="bottom" className="rounded-t-3xl pb-[max(1rem,env(safe-area-inset-bottom))] max-h-[80dvh] overflow-y-auto">
          <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-muted-foreground/30" />
          <SheetHeader className="text-left">
            <SheetTitle>More</SheetTitle>
            <SheetDescription className="sr-only">More sections of the student portal</SheetDescription>
          </SheetHeader>
          <div className="px-4 pb-2 space-y-1">
            {overflow.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => { setMoreOpen(false); onSelect(t.id); }}
                className={cn(
                  'w-full flex items-center gap-3 rounded-2xl px-3 min-h-[52px] text-left active:bg-muted transition-colors',
                  activeId === t.id ? 'bg-primary/10 text-primary' : 'hover:bg-muted/60'
                )}
              >
                <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-muted/70">{t.icon}</span>
                <span className="flex-1 text-sm font-medium">{t.label}</span>
                {!!t.count && t.count > 0 && <span className="text-xs font-bold bg-primary text-primary-foreground rounded-full px-2 py-0.5">{t.count}</span>}
                <ChevronRight className="w-4 h-4 text-muted-foreground" />
              </button>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
