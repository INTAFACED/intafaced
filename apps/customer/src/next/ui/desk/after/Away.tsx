/** What happened while nobody looked. Its file comes only with an absence to tell of, or with the search that is asked about one. */
import { useMemo, useRef } from 'react';
import type { Dec, OrderRecord, Past, Trade } from '../../../plug';
import type { Activity } from '../../../plug/money';
import type { Away } from '../../../plug/markets';
import type { Line } from '../../../plug/lines';
import { age } from '../../../base/format';
import { isZero } from '../../../base/dec';
import { cash, tone, useFeed, usePlug, useShell, val } from '../core';
import { LastTrade, Strip, useMemory } from './Line';
import { AGAIN, useAgainOnce, worstOf } from '../../../base/again';
import { nothing } from './memory';
import { missed, type Missed } from './missed';
import { usePlayed } from './SaidWas';

/** All that happened to the account between two moments, the worst first: the line over the positions and the search tell the same. */
export function useMissed(from: number, to: number): readonly Missed[] {
  const p = usePlug();
  const feeds = {
    trades: useFeed<readonly Trade[] | null>(p.trades ?? nothing),
    past: useFeed<readonly Past[] | null>(p.past ?? nothing),
    fills: useFeed(p.fills),
    records: useFeed<readonly OrderRecord[] | null>(p.records ?? nothing),
    orders: useFeed(p.orders),
    positions: useFeed(p.positions),
  };
  const trades = val(feeds.trades),
    past = val(feeds.past),
    fills = val(feeds.fills),
    orders = val(feeds.orders),
    positions = val(feeds.positions);
  const events = val(useFeed(p.events));
  // What was read before they left knows nothing of what came after.
  const unread = (['trades', 'fills', 'orders', 'positions'] as const).filter((name) =>
    (name === 'orders' ? [feeds.orders, feeds.past] : [feeds[name]]).some(
      (one) => one.is === 'unknown' || (one.is === 'old' && one.at < from),
    ),
  );
  const away = val(useFeed<Away | null>(p.daily?.away ?? nothing));
  const paid = val(useFeed<Activity | null>(useMemo(() => p.money?.activity({ from, to, what: 'funding' }) ?? nothing, [p, from, to])));
  const spoke = useRef<string | null>(null);
  const list = missed({
    from,
    to,
    trades: trades ?? [],
    past: past ?? [],
    events: events ?? [],
    fills: fills ?? [],
    records: val(feeds.records) ?? [],
    orders: orders ?? [],
    positions: positions ?? [],
    away: away && Math.abs(away.since - from) < 30 * 60_000 ? away : null,
    funding: paid?.sums?.funding ?? null,
    unread,
    ...(spoke.current ? { spoke: spoke.current } : {}),
  });
  spoke.current = list.find((x) => x.id === 'move')?.words ?? spoke.current;
  return list;
}
export function WhileAway({
  from,
  to,
  open,
  head,
  win = null,
  sold = null,
}: {
  from: number;
  to: number;
  open: (kind: string) => void;
  head?: boolean | undefined;
  win?: Line | null;
  sold?: Line | null;
}) {
  const p = usePlug(),
    m = useMemory(),
    { go } = useShell(),
    play = usePlayed(),
    again = useAgainOnce(p, worstOf(val(useFeed<readonly Trade[] | null>(p.trades ?? nothing)), from, to), () => go('replay'));
  const since = useFeed<Dec | null>(useMemo(() => p.since?.(from) ?? nothing, [p, from]));
  const made = m.made(to, since, useFeed(p.who));
  const list = useMissed(from, to);
  if (!list.length) return head ? null : <LastTrade open={open} win={win} sold={sold} />;
  return (
    <Strip head={head} done={m.forget} label="While you were away">
      <b>{age(from, to)} away</b>
      {made && !isZero(made) && (
        <button onClick={() => open('account')}>
          Account<b className={tone(made)}>{cash(made, true)}</b>
        </button>
      )}
      {list.slice(0, made ? 3 : 4).map((x) => (
        <button
          key={x.id}
          onClick={() => {
            if (x.tab) open(x.tab);
            if (x.trade) play(x.trade);
            else if (x.market) go('desk', x.market);
          }}
        >
          {x.words}
          {x.figure && <b className={tone(x.figure.sign)}>{x.figure.text}</b>}
        </button>
      ))}
      {list.length > (made ? 3 : 4) && (
        <button className="muted" onClick={() => open('history')}>
          {list.length - (made ? 3 : 4)} more
        </button>
      )}
      {again && (
        <button type="button" onClick={again}>
          {AGAIN}
        </button>
      )}
    </Strip>
  );
}
