import type * as React from 'react';

function arrowTarget({ key, at, count, rtl = false }: { key: string; at: number; count: number; rtl?: boolean }): number | null {
  if (count < 1 || at < 0 || at >= count) return null;
  const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
  const back = rtl ? 'ArrowRight' : 'ArrowLeft';
  if (key === forward) return (at + 1) % count;
  if (key === back) return (at - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

function arrowFocusIn({
  buttons,
  from,
  key,
  rtl = false,
}: {
  buttons: readonly { focus(): void }[];
  from: unknown;
  key: string;
  rtl?: boolean;
}): boolean {
  const next = arrowTarget({ key, at: buttons.findIndex((b) => b === from), count: buttons.length, rtl });
  const to = next === null ? undefined : buttons[next];
  if (!to) return false;
  to.focus();
  return true;
}

export function moveFocusByArrow(event: React.KeyboardEvent<HTMLElement>): void {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const row = event.currentTarget;
  const buttons = Array.from(row.querySelectorAll<HTMLButtonElement>(':scope > button:not(:disabled)')).filter(
    (button) => button.style.display !== 'none',
  );
  const rtl = row.ownerDocument.defaultView?.getComputedStyle(row).direction === 'rtl';
  if (arrowFocusIn({ buttons, from: event.target, key: event.key, rtl })) event.preventDefault();
}
