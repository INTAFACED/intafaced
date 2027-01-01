/** The way to money where the wallet is empty: how much of what lies in Spending or in trading comes here, what that costs and when it is here, all of it said before anything is agreed to. */
import { noBetter, noLess } from '../../../base/cents.ts';
import { NOT_YET } from '../../../base/known.ts';
import { useLive, useNow } from '../../../base/use-live.ts';
import { useEffect, useRef, useState, type JSX } from 'react';
import { add, cmp, isDec, isZero, sub } from '../../../base/dec.ts';
import type { Dec, Plug } from '../../../plug.ts';
import type { Move, Way } from '../../../plug/money.ts';
import { cash, useKnown, usePlug } from '../../columns/kit.tsx';
import { useNumber } from '../../columns/number.ts';
import { sumIn } from '../../columns/outcome.ts';
import type { Page } from '../../columns/trail.ts';
import { SOURCES, comes, useComing } from '../../pay/acts.ts';
import { short } from '../../pay/words.ts';

export interface Source {
  readonly from: 'spending' | 'trading';
  readonly name: string;
  readonly most: Dec;
  readonly fee: Dec;
}
/** Where dollars can come from now, the one without a fee first, all of it in whole cents: never more than lies there, and never less than it costs. Null: from nowhere, or nobody can say what it costs. */
export function sourceOf(ways: readonly Way[] | null): Source | null {
  for (const [from, name] of SOURCES) {
    const way = ways?.find((one) => one.from === from && one.to === 'wallet' && one.asset === 'USDC');
    if (way && !way.off && way.most !== null && way.fee !== null && cmp(noBetter(way.most), noLess(way.fee)) > 0)
      return { from, name, most: noBetter(way.most), fee: noLess(way.fee) };
  }
  return null;
}
/** What leaves so that just this much arrives: the fee goes on top, and nobody finds less in the wallet than they typed. */
export const leavesFor = (arrives: Dec, { fee }: Pick<Source, 'fee'>): Dec => add(arrives, fee);
export const lands = ({ most, fee }: Source): Dec => sub(most, fee);
const FEW = ['50', '100', '500'] as const;
const inTime = (seconds: number): string => (seconds < 90 ? `in about ${seconds} seconds` : `in about ${Math.round(seconds / 60)} minutes`);

/** What a shop's bill lacks in Spending, and the move from Trading that brings just that, its fee on top. */
export interface TopUp {
  /** On its way already, so nobody brings it twice. */ readonly coming: Move | undefined;
  /** `less`: Trading is known to have too little. `why`: it can't be moved or can't be read, in a sentence. Null: it is still being read. */
  readonly move: { readonly leaves: Dec; readonly fee: Dec } | 'less' | { readonly why: string } | null;
}
const toSpending = (amount: Dec) => ({ do: 'move', asset: 'USDC', amount, from: 'trading', to: 'spending' }) as const;
/** `landed`: what came from Trading is in Spending now. */
export function useTopUp(lacks: Dec | null, landed: () => void): TopUp {
  const { money } = usePlug(),
    coming = useKnown(money?.moves)?.find(
      (m) => m.from.where === 'trading' && m.to.where === 'spending' && (m.state === 'moving' || m.state === 'asking'),
    ),
    waited = useRef<string | null>(null),
    tell = useRef(landed);
  const ways = useLive(money?.ways ?? NOT_YET);
  // A preview tells nobody when what it waits for was read, so it is asked again.
  useNow();
  useEffect(() => {
    tell.current = landed;
  });
  useEffect(() => {
    if (!coming && waited.current) tell.current();
    waited.current = coming?.id ?? null;
  }, [coming]);
  if (lacks === null || !money) return { coming, move: null };
  if (ways.is === 'loading') return { coming, move: null };
  const way = money.preview(toSpending(lacks)).way,
    fee = noLess(way?.fee ?? '0'),
    leaves = leavesFor(noLess(lacks), { fee });
  if (way && way.fee !== null && way.most !== null && cmp(leaves, way.most) > 0) return { coming, move: 'less' };
  const stop = money.preview(toSpending(leaves)).problems.find((one) => one.weight === 'stops');
  return { coming, move: !stop ? { leaves, fee } : stop.reading ? null : { why: stop.words } };
}
/** The form of that move, with the amount in it. */
export const topUpPage = (amount: Dec): Page => ({ k: 'shift', from: 'trading', to: 'spending', amount });

export const useSource = (plug: Plug): Source | null => sourceOf(useKnown(plug.money?.ways));
export function Bring({ goes }: { goes(page: Page): void }): JSX.Element | null {
  const plug = usePlug(),
    coming = useComing(),
    source = useSource(plug);
  if (coming)
    return (
      <div className="py-bring">
        <p role="status">{comes(coming)}</p>
        <button type="button" className="press quiet" onClick={() => goes({ k: 'move', id: coming.id })}>
          View transfer
        </button>
      </div>
    );
  return source && plug.money ? <Much key={source.from} source={source} preview={plug.money.preview} goes={goes} /> : null;
}
function Much({
  source,
  preview,
  goes,
}: {
  source: Source;
  preview: NonNullable<Plug['money']>['preview'];
  goes(page: Page): void;
}): JSX.Element {
  const whole = lands(source),
    few = FEW.filter((one) => cmp(one, whole) < 0),
    [text, type] = useState<string>(few.includes('100') ? '100' : (few[0] ?? whole)),
    field = useNumber(text, type, { group: true }),
    arrives = isDec(text) && !isZero(text) ? text : null,
    draft =
      arrives === null
        ? null
        : ({ do: 'move', asset: 'USDC', amount: leavesFor(arrives, source), from: source.from, to: 'wallet' } as const),
    seen = draft ? preview(draft) : null,
    stops = seen?.problems.find((one) => one.weight === 'stops')?.words ?? null,
    isFree = isZero(source.fee);
  return (
    <div className="py-bring">
      <h3>
        {source.name} · {cash(source.most)} available
      </h3>
      <div className="py-sum">
        <label>
          <em>$</em>
          <input
            inputMode="decimal"
            autoComplete="off"
            aria-label="Amount to receive in your wallet"
            placeholder="0"
            value={field.value}
            onChange={field.onChange}
            onBlur={field.left}
          />
        </label>
        <div className="chips" role="group" aria-label="Quick amounts">
          {few.map((one) => (
            <button key={one} type="button" aria-pressed={text === one} onClick={() => type(one)}>
              {short(one)}
            </button>
          ))}
          <button type="button" aria-pressed={text === whole} onClick={() => type(whole)}>
            All
          </button>
        </div>
      </div>
      {draft && seen ? (
        <p className={stops ? 'rk-warn' : 'rk-note'} aria-live="polite">
          {stops ??
            `You receive ${cash(arrives)}${seen.takes === null ? '' : ` ${inTime(seen.takes)}`}. ${
              isFree ? 'No fee.' : `${cash(draft.amount)} leaves ${source.name}, including a ${sumIn('USDC', source.fee)} fee.`
            }${seen.risk?.after ? ' Less margin for open positions. Review the change before confirming.' : ''}`}
        </p>
      ) : (
        <p className="rk-note">Enter the amount to receive.</p>
      )}
      <button
        type="button"
        className="press"
        disabled={!draft || !!stops}
        onClick={() => {
          if (draft) goes({ k: 'suremoney', draft });
        }}
      >
        {arrives ? `Review ${short(arrives)} transfer` : 'Review transfer'}
      </button>
    </div>
  );
}
