/** What this shop sold lately, each with its price: one press fills in both. */
import { useMemo, type JSX } from 'react';
import { cmp, plain } from '../../../base/dec.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Came } from '../../../plug/rooms/get-paid.ts';
import type { TillPart } from '../../../plug/rooms/till.ts';
import { useSpeech } from '../../../speech/speech.ts';
import { cash } from '../../columns/figure.ts';

const FEW = 6;
export interface Sold {
  readonly what: string;
  /** As somebody would type it: whole cents. */
  readonly amount: string;
}
/** What came without a yes was no sale, and an order of a web shop is nothing to sell at a till. */
export const soldBefore = (came: readonly Came[]): readonly Sold[] =>
  onceEach(came.filter((one) => one.kind === 'sale' && !one.stray && !one.web).map((one) => ({ what: one.for, amount: one.amount })));
/** The newest first, each thing at each price once. */
export function onceEach(lately: readonly Sold[]): readonly Sold[] {
  const seen = new Map<string, Sold>();
  for (const one of lately) {
    const [whole = '0', cents = ''] = plain(one.amount).split('.'),
      what = one.what.trim();
    if (!what || cents.length > 2) continue;
    const amount = `${whole}.${cents.padEnd(2, '0')}`,
      key = JSON.stringify([what.toLowerCase(), amount]);
    if (!seen.has(key)) seen.set(key, { what, amount });
    if (seen.size === FEW) break;
  }
  return [...seen.values()];
}
interface Picks {
  off: boolean;
  /** What stands in the form now. */ on: { readonly what: string; readonly amount: string | null };
  pick(one: Sold): void;
}
export function SellAgain({ sales, off, on, pick }: Picks & { sales: TillPart['sales'] }): JSX.Element | null {
  const morning = useLive(sales.morning),
    came = 'value' in morning ? morning.value.came : undefined,
    all = useMemo(() => soldBefore(came ?? []), [came]);
  return all.length ? <Chips all={all} off={off} on={on} pick={pick} /> : null;
}
export function Chips({ all, off, on, pick }: Picks & { all: readonly Sold[] }): JSX.Element {
  const { say, money } = useSpeech();
  return (
    <div className="till-again" role="group" aria-label={say('Sell again')}>
      <span>{say('Sell again')}</span>
      {all.map((one) => (
        <button
          key={JSON.stringify([one.what, one.amount])}
          type="button"
          disabled={off}
          aria-pressed={one.what === on.what && on.amount !== null && cmp(one.amount, on.amount) === 0}
          onClick={() => pick(one)}
        >
          <b>{one.what}</b> {money(cash(one.amount))}
        </button>
      ))}
    </div>
  );
}
