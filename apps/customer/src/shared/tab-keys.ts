import type { KeyboardEvent } from 'react';
import { isRightToLeft, nextTabIndex, readingArrow } from '@intafaced/ui/lit/templates';

export function tabKeys<T>(tabs: readonly T[], chosen: T, choose: (next: T) => void) {
  return (event: KeyboardEvent<HTMLElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const list = event.currentTarget;
    const next = nextTabIndex(Math.max(0, tabs.indexOf(chosen)), readingArrow(event.key, isRightToLeft(list)), tabs.length);
    if (next === null) return;
    event.preventDefault();
    choose(tabs[next]!);
    list.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };
}
