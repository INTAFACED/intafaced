import { useState } from 'react';
import { observeResize } from '../../../../shared/outside';
import { FULL_CHART, type ChartTier } from './chart-air';

const PARTS = ['foot', 'tags', 'tools', 'compare', 'amount', 'book'] as const;
export type LeftOut = Readonly<Record<(typeof PARTS)[number], boolean>> & { readonly tier: ChartTier };

const NOTHING: LeftOut = { foot: false, tags: false, tools: false, compare: false, amount: false, book: false, tier: FULL_CHART };
const TIERS: readonly ChartTier[] = [0, 1, 2, 3, FULL_CHART];

function leftOutBySize(inside: Element): LeftOut {
  const style = getComputedStyle(inside);
  const said = (part: string) => style.getPropertyValue(`--pc-${part}`).trim();
  const out = (part: string) => said(part) === 'out';
  return {
    foot: out('foot'),
    tags: out('tags'),
    tools: out('tools'),
    compare: out('compare'),
    amount: out('amount'),
    book: out('book'),
    tier: TIERS.find((tier) => String(tier) === said('tier')) ?? FULL_CHART,
  };
}

export function useLeftOut(): readonly [LeftOut, (panel: HTMLElement | null) => (() => void) | undefined] {
  const [leftOut, setLeftOut] = useState(NOTHING);
  const [watch] = useState(() => (panel: HTMLElement | null) => {
    const inside = panel?.querySelector('.chart-body');
    if (!panel || !inside) return undefined;
    const read = () =>
      setLeftOut((was) => {
        const now = leftOutBySize(inside);
        return was.tier === now.tier && PARTS.every((part) => was[part] === now[part]) ? was : now;
      });
    read();
    return observeResize([panel, inside], read);
  });
  return [leftOut, watch];
}
