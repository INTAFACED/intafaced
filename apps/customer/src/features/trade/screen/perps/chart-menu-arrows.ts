import type { KeyboardEvent } from 'react';

export function stepThroughMenu(event: KeyboardEvent<HTMLElement>): void {
  const menu = event.currentTarget;
  const from = event.target;
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (!(from instanceof HTMLElement) || !menu.contains(from) || from.matches('input, textarea, select')) return;
  const keys = [...menu.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')].filter((key) => !key.closest('[hidden]'));
  const last = keys.length - 1;
  if (last < 0) return;
  const at = keys.findIndex((key) => key === from);
  const to = { ArrowDown: at === last ? 0 : at + 1, ArrowUp: at <= 0 ? last : at - 1, Home: 0, End: last }[event.key];
  if (to === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  keys[to]!.focus();
}
