/**
 * A public account that somebody borrowed, on the desk. The question they asked on Home goes on here, about the same trade and
 * the same percent (`Plug.borrowed`), and its answer is the same sum. The line that says whose it isn't is `LookOnly.tsx`.
 */
import { useEffect, useMemo, useState } from 'react';
import { still } from '../../../base/known';
import { percentAsked } from '../../../base/asked-move';
import { later, Waits } from '../../columns/later.tsx';
import type { Dec, Live, Market, Position } from '../../../plug';
import type { Asked } from '../../../plug/copy';
import { useFeed, usePlug, val } from '../core';
import './borrowed.css';

const FIRST: Asked = { market: null, move: null, all: false };
const NOTHING_ASKED: Live<Asked> = still<Asked>({ is: 'known', value: FIRST, at: 0 });
export function useAsked(): [Asked, (part: Partial<Asked>) => void] {
  const asked = usePlug().borrowed?.asked,
    now = val(useFeed(asked ?? NOTHING_ASKED)) ?? FIRST;
  return [now, (part) => asked?.set({ ...now, ...part })];
}

type Sums = Pick<typeof import('../../../base/trade-risk'), 'byLoss'>;
let came: Sums | null = null;
const ASKED_AGAIN_MS = 5_000;
/** The sums about somebody else's trades. Only a borrowed account needs them, so they come with the first one. */
function useSums(wanted: boolean): Sums | null {
  const [sums, take] = useState(() => came),
    waits = wanted && !sums;
  useEffect(() => {
    if (!waits) return;
    let gone = false;
    const ask = (): void =>
      void import('../../../base/trade-risk').then(
        (it) => {
          came = it;
          if (!gone) take(it);
        },
        () => undefined,
      );
    ask();
    const again = setInterval(ask, ASKED_AGAIN_MS);
    return () => {
      gone = true;
      clearInterval(again);
    };
  }, [waits]);
  return sums;
}
/** What each trade makes if its own price moves against it, for its row: nothing stands there until that is worked out. Null: this isn't a borrowed account. */
export function useAgainst(positions: readonly Position[] | undefined): { percent: number; of: ReadonlyMap<string, Dec | null> } | null {
  const p = usePlug(),
    [{ move }] = useAsked(),
    percent = percentAsked(move),
    on = !!p.borrowed,
    sums = useSums(on);
  return useMemo(
    () =>
      on
        ? {
            percent,
            of: new Map(sums?.byLoss(p.whatIf, positions ?? [], percent).map(({ trade, change }) => [trade.market, change])),
          }
        : null,
    [on, p, positions, percent, sums],
  );
}

const Moves = later<{ m: Market; trade: Position }>(() => import('./IfItMoves').then((it) => it.IfItMoves));
/** What the trade in front would make at another price. Only a borrowed account has this line, so it comes with one, and its place is kept until then. */
export function IfItMoves(is: { m: Market; trade: Position }) {
  const way = Moves.useWay(true);
  if (way.is) return <way.is {...is} />;
  return (
    <div className="ifMoves">
      {way.failed ? (
        <Waits way={way} />
      ) : (
        <>
          <p>If {is.m.base} moves…</p>
          <small>From now, before fees</small>
        </>
      )}
    </div>
  );
}
