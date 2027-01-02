/** The two limits somebody types for how far from the best price a market order and a close may go. The desk's card and the phone's Pro draw the same one. */
import { useState } from 'react';
import type { Dec, Slippage } from '../plug.ts';
import { mul } from './dec.ts';
import { percent } from './offer.ts';
import { slipTyped, type OwnSlips } from './slippage.ts';

const inPercent = (share: Dec | null): string => (share === null ? '' : mul(share, '100', 'floor'));
export const slipNow = (own: Dec | null, most: Dec | null): string => ((own ?? most) ? percent((own ?? most)!) : 'Unknown');
export const SLIP_FIELDS = [
  ['open', 'Market orders'],
  ['close', 'Market closes'],
] as const;

interface Read {
  /** What stands under the field: the largest there is, or why what was typed isn't one. */
  readonly says: string;
  readonly wrong: boolean;
}
export function useSlipForm(now: Slippage): {
  typed: Readonly<Record<keyof OwnSlips, string>>;
  type(key: keyof OwnSlips, to: string): void;
  each: Readonly<Record<keyof OwnSlips, Read>>;
  /** What would be kept. Null: one of them isn't a limit. */
  next: OwnSlips | null;
} {
  const [typed, type] = useState({ open: inPercent(now.open ?? now.most.open), close: inPercent(now.close ?? now.most.close) });
  const read = (key: keyof OwnSlips) => (now.most[key] === null ? { slip: now[key] } : slipTyped(typed[key], now.most[key]!)),
    [open, close] = [read('open'), read('close')],
    says = (key: keyof OwnSlips, one: ReturnType<typeof read>): Read =>
      'no' in one
        ? { says: one.no, wrong: true }
        : { says: now.most[key] === null ? 'Limit unknown right now' : `Limit ${percent(now.most[key]!)}`, wrong: false };
  return {
    typed,
    type: (key, to) => type((was) => ({ ...was, [key]: to })),
    each: { open: says('open', open), close: says('close', close) },
    next: 'no' in open || 'no' in close ? null : { open: open.slip, close: close.slip },
  };
}
/** What a tighter limit does, and what it leaves alone. */
export const slipNote = ({ most }: Slippage): string =>
  `A tighter limit can leave part of an order or a close unfilled. Stop losses keep their own${most.close ? `, ${percent(most.close)}` : ''}.`;
