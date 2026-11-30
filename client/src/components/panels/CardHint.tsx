import type { ReactElement } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

// Hover or keyboard-focus explanation of a card or menu item
export function CardHint({ text, side, children }: { text?: string; side?: 'top' | 'right'; children: ReactElement }) {
  if (!text) return children;
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side} sideOffset={6} className="max-w-64 leading-relaxed">{text}</TooltipContent>
    </Tooltip>
  );
}
