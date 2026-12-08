/**
 * The WAI-ARIA tabs keys for a room's own `role="tablist"`: put on the list's `onKeyDown`, the arrows, Home and End
 * choose the tab they reach (wrapping, reading order on a right-to-left page) and move focus to it. Arrows held with
 * Shift, Alt, Ctrl or ⌘ are left alone (a desk's own shortcuts). The room still gives the chosen tab `tabIndex={0}` and
 * every other `-1`, so only the chosen tab is in the Tab order. A row that can take the kit's `TabList` uses that.
 */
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
