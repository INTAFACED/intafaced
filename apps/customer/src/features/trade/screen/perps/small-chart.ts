import { useState } from 'react';
import { observeResize } from '../../../../shared/outside';

const PARTS = ['foot', 'tags', 'tools', 'amount', 'book'] as const;
export type LeftOut = Readonly<Record<(typeof PARTS)[number], boolean>>;

const NOTHING: LeftOut = { foot: false, tags: false, tools: false, amount: false, book: false };

function leftOutBySize(inside: Element): LeftOut {
  const style = getComputedStyle(inside);
  const out = (part: string) => style.getPropertyValue(`--pc-${part}`).trim() === 'out';
  return { foot: out('foot'), tags: out('tags'), tools: out('tools'), amount: out('amount'), book: out('book') };
}

export function useLeftOut(): readonly [LeftOut, (panel: HTMLElement | null) => (() => void) | undefined] {
  const [leftOut, setLeftOut] = useState(NOTHING);
  const [watch] = useState(() => (panel: HTMLElement | null) => {
    const inside = panel?.querySelector('.chart-body');
    if (!panel || !inside) return undefined;
    const read = () =>
      setLeftOut((was) => {
        const now = leftOutBySize(inside);
        return PARTS.every((part) => was[part] === now[part]) ? was : now;
      });
    read();
    return observeResize([panel, inside], read);
  });
  return [leftOut, watch];
}
