/** The last finished trade of somebody's own on the chart where it happened: every fill in place, and what was left of it in one line that opens. */
import { useEffect, useEffectEvent, useMemo, useState, useSyncExternalStore } from 'react';
import { leftWords, type LastTrade } from '../../../base/last-trade';
import { toPixel } from '../../../base/dec';
import type { Market } from '../../../plug';
import { cash, Icon, Pair, price, tone, units, useShell } from '../core';
import { Sums, useEnded, useLastTrade } from '../parts/OwnTrades';
import type { Stage, Told } from './stage';
import { type Interval, lasts } from './steps';

const STEPS = ['1m', '3m', '5m', '15m', '30m', '1h', '2h', '4h', '12h', '1d'] as const satisfies readonly Interval[];
/** The finest interval on which the trade is a picture and not a strip, and whose candles the exchange still has. */
export const intervalOf = ({ openedAt, closedAt }: Pick<LastTrade, 'openedAt' | 'closedAt'>, now: number): Interval =>
  STEPS.find((iv) => (closedAt - openedAt) / lasts(iv) <= 90 && (now - openedAt) / lasts(iv) <= 900) ?? '1w';

function wordsOf({ side, size, fills, count }: LastTrade): Told['words'] {
  const [into, out] = side === 'long' ? (['buy', 'sell'] as const) : (['sell', 'buy'] as const),
    say = (which: 'buy' | 'sell') => {
      const all = fills.filter((f) => f.side === which).length,
        name = which === 'buy' ? 'Buy' : 'Sell';
      // Where the list lacks some of them nobody can count them.
      return fills.length < count ? `${name}s` : all === 1 ? `${name} ${units(size)}` : `${all} ${name.toLowerCase()}s`;
    };
  return [
    { text: say(into), side: into },
    { text: say(out), side: out },
  ];
}
/** The trade this chart tells, or nothing: only the chart in front of them, and only while they look at their own trades. */
export function useTold(m: Market): LastTrade | null {
  const { market } = useShell(),
    last = useLastTrade(m.id),
    ended = useEnded(m.id);
  return market === m.id && !ended ? (last ?? null) : null;
}
export function ToldTrade({
  of,
  stage,
  m,
  iv,
  framed,
  frame,
}: {
  of: LastTrade;
  stage: Stage;
  m: Market;
  iv: Interval;
  framed: boolean;
  frame: () => void;
}) {
  const [open, show] = useState(false),
    state = useSyncExternalStore(stage.state.watch, stage.state.read);
  const told = useMemo<Told>(
    () => ({
      from: of.openedAt,
      to: of.closedAt,
      entry: toPixel(of.entry),
      exit: toPixel(of.exit),
      fills: of.fills.map((f) => ({ t: f.at, p: toPixel(f.price), side: f.side })),
      words: wordsOf(of),
    }),
    [of],
  );
  useEffect(() => {
    stage.tell(told);
    return () => stage.tell(null);
  }, [stage, told]);
  // The candles come in pieces, and an older trade needs older ones.
  const bring = useEffectEvent(() => stage.showTrade(told));
  useEffect(() => {
    if (framed && (state.is === 'known' || state.is === 'old')) bring();
    // Only for another trade: when older ones have come, the same one stands where they may have moved it to.
  }, [stage, of.id, framed, iv, state.is]);
  return (
    <div className="told">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          if (!framed) frame();
          show(!open);
        }}
      >
        <b className={tone(of.left)}>{cash(of.left, true)}</b>
        {leftWords(of)}
        <Icon name="down" size={12} />
      </button>
      {open && (
        <div className="toldSums">
          <Pair name={(of.side === 'long' ? 'Bought ' : 'Sold ') + units(of.size) + ' ' + m.base}>{price(of.entry, m)}</Pair>
          <Pair name={of.side === 'long' ? 'Sold' : 'Bought back'}>{price(of.exit, m)}</Pair>
          <Sums of={of} />
        </div>
      )}
    </div>
  );
}
