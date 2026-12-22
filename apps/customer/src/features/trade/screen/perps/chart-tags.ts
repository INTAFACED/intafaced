import { contrastRatio } from '@intafaced/ui/lit';
import { chartValue } from '../../../../shared/chart-value';
import { displayAmount } from '../../../../shared/money';
import type { ChartOrderLine } from '../chart/PriceChart';
import type { chartTagsCopy } from './chart-tags-copy';
import { RANK, type Rank } from './tag-rows';

type T = ReturnType<typeof chartTagsCopy.useCopy>['t'];

export type TagTone = 'up' | 'down' | 'quiet';
export type TagKind = 'stop' | 'target' | 'entry' | 'liquidation' | 'buy' | 'sell' | 'line';

export interface ChartTag {
  id: string;
  order?: string;
  kind: TagKind;
  tone: TagTone;
  rank: Rank;
  at: number;
  price: string;
  role: string;
  words: string;
  name: string;
  solid: boolean;
  drawn: boolean;
}

export interface ForeignLine {
  price: number;
  title: string;
}

const protects = (kind: TagKind) => kind === 'stop' || kind === 'target' || kind === 'liquidation' || kind === 'entry';
export const isProtective = (tag: ChartTag) => protects(tag.kind);

const ROLE = {
  stop: 'Tag stop',
  target: 'Tag target',
  entry: 'Tag entry',
  liquidation: 'Tag liquidation',
  buy: 'Tag buy',
  sell: 'Tag sell',
} as const;
const TONE: Readonly<Record<TagKind, TagTone>> = {
  stop: 'down',
  target: 'up',
  entry: 'quiet',
  liquidation: 'quiet',
  buy: 'up',
  sell: 'down',
  line: 'quiet',
};
const COUNT = {
  stop: 'Count stop',
  target: 'Count target',
  entry: 'Count line',
  liquidation: 'Count line',
  buy: 'Count buy',
  sell: 'Count sell',
  line: 'Count line',
} as const;

function nameOf(line: ChartOrderLine, kind: TagKind, base: string, t: T): string {
  const size = line.size === undefined ? null : displayAmount(line.size);
  if (kind === 'entry' && line.entry) return t('Name entry', { side: line.entry.side, size: displayAmount(line.entry.size), base });
  if (kind === 'liquidation') return t('Name liquidation');
  if (kind === 'stop' && size !== null && line.of !== undefined) return t('Name stop part', { size, of: displayAmount(line.of), base });
  if (kind === 'stop') return size === null ? t('Name stop whole') : t('Name stop', { size, base });
  if (kind === 'target') return size === null ? t('Name target whole') : t('Name target', { size, base });
  if (line.full) return line.full;
  if (kind === 'line' || size === null) return line.title ?? '';
  return t(kind === 'buy' ? 'Name buy' : 'Name sell', { size, base });
}

export const orderTagId = (order: string) => `order:${order}`;

export function tagsOf(lines: readonly ChartOrderLine[], foreign: readonly ForeignLine[], base: string, t: T): ChartTag[] {
  const seen = new Map<string, number>();
  const idOf = (kind: string) => {
    const n = seen.get(kind) ?? 0;
    seen.set(kind, n + 1);
    return n === 0 ? kind : `${kind}:${n}`;
  };
  const own = lines.map((line): ChartTag => {
    const kind: TagKind = line.kind ?? (line.size === undefined ? 'line' : line.side);
    const role = kind === 'line' ? (line.title ?? '') : t(ROLE[kind]);
    return {
      ...(line.order ? { id: orderTagId(line.order), order: line.order } : { id: idOf(kind) }),
      kind,
      tone: TONE[kind],
      rank: kind === 'buy' || kind === 'sell' ? RANK.order : kind === 'line' ? RANK.line : RANK[kind],
      at: chartValue(line.price),
      price: line.price,
      role,
      words:
        (kind === 'buy' || kind === 'sell' || kind === 'stop') && line.size !== undefined ? `${role} ${displayAmount(line.size)}` : role,
      name: nameOf(line, kind, base, t),
      solid: kind === 'entry',
      drawn: false,
    };
  });
  const others = foreign.map(({ price, title }): ChartTag => ({
    id: idOf('foreign'),
    kind: 'line',
    tone: 'quiet',
    rank: RANK.line,
    at: price,
    price: String(price),
    role: title,
    words: title,
    name: title,
    solid: false,
    drawn: true,
  }));
  return [...own, ...others];
}

export const countOf = (kind: TagKind, count: number, t: T): string => t(COUNT[kind], { count });

const READABLE = 4.5;
export function inkOn(fill: string, dark: string, light: string): string {
  try {
    return contrastRatio(fill, dark) >= Math.min(READABLE, contrastRatio(fill, light)) ? dark : light;
  } catch {
    return dark;
  }
}
