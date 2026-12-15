import type { KeyboardEvent } from 'react';

export function stepFocus(event: KeyboardEvent<HTMLElement>, selector: string, axis: 'row' | 'column') {
  const { key, currentTarget, target } = event;
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !(target instanceof HTMLElement))
    return;
  if (!target.matches(selector)) return;
  const rtl = axis === 'row' && currentTarget.matches(':dir(rtl)');
  const before = axis === 'column' ? 'ArrowUp' : rtl ? 'ArrowRight' : 'ArrowLeft';
  const after = axis === 'column' ? 'ArrowDown' : rtl ? 'ArrowLeft' : 'ArrowRight';
  if (key !== 'Home' && key !== 'End' && key !== before && key !== after) return;
  const items = Array.from(currentTarget.querySelectorAll<HTMLElement>(selector));
  const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1 : items.indexOf(target) + (key === before ? -1 : 1);
  event.preventDefault();
  items[next]?.focus();
}
