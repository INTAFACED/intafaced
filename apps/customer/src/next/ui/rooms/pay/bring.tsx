/** The way to money where the wallet is empty: how much of what lies in Spending or in trading comes here, what that costs and when it is here, all of it said before anything is agreed to. */
import { useState, type JSX } from 'react';
import { add, cmp, isDec, isZero, round, sub } from '../../../base/dec.ts';
import type { Dec, Plug } from '../../../plug.ts';
import type { Way } from '../../../plug/money.ts';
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
    if (way && !way.off && way.most !== null && way.fee !== null && cmp(round(way.most, 2, 'floor'), round(way.fee, 2, 'ceil')) > 0)
      return { from, name, most: round(way.most, 2, 'floor'), fee: round(way.fee, 2, 'ceil') };
  }
  return null;
}
/** What leaves so that just this much arrives: the fee goes on top, and nobody finds less in the wallet than they typed. */
export const leavesFor = (arrives: Dec, { fee }: Pick<Source, 'fee'>): Dec => add(arrives, fee);
export const lands = ({ most, fee }: Source): Dec => sub(most, fee);
const FEW = ['50', '100', '500'] as const;
const inTime = (seconds: number): string => (seconds < 90 ? `In about ${seconds} seconds` : `In about ${Math.round(seconds / 60)} minutes`);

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
        <div className="py-costs" aria-live="polite">
          {stops ? (
            <p className="rk-warn">{stops}</p>
          ) : (
            <>
              <dl className="py-rows">
                <div>
                  <dt>From {source.name}</dt>
                  <dd>{cash(draft.amount)}</dd>
                </div>
                <div>
                  <dt>Fee</dt>
                  <dd>{isFree ? 'None' : sumIn('USDC', source.fee)}</dd>
                </div>
                <div>
                  <dt>You receive</dt>
                  <dd>{cash(arrives)}</dd>
                </div>
                {seen.takes === null ? null : (
                  <div>
                    <dt>Arrives</dt>
                    <dd>{inTime(seen.takes)}</dd>
                  </div>
                )}
              </dl>
              {seen.risk?.after ? <p className="rk-warn">Less margin for your open positions. See how much in the review.</p> : null}
            </>
          )}
        </div>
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
        {arrives ? `Transfer ${short(arrives)} to wallet` : 'Transfer to wallet'}
      </button>
    </div>
  );
}
