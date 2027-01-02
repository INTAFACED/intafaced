/** What stands under a form or a review: never decoration, always what helps to decide there. */
import { type JSX } from 'react';
import { atStops } from '../../base/at-stops.ts';
import { noBetter } from '../../base/cents.ts';
import { add } from '../../base/dec.ts';
import { atExit } from '../../base/exits.ts';
import { still } from '../../base/known.ts';
import { stopNoun } from '../../base/stop-words.ts';
import { useLive } from '../../base/use-live.ts';
import type { Danger, Dec, MarketId } from '../../plug.ts';
import { makes } from './cents.ts';
import { listed } from './cents-of.ts';
import { useSoon } from './home.tsx';
import { SoonRow } from './home-rows.tsx';
import { Away, Face, Sign, day, marketsBy, useKnown, usePlug, Left } from './kit.tsx';
import { Fact, Part, Row } from './pieces.tsx';
import { cash, priced, tone } from './figure.ts';
import { outcomeOf, whenEnded } from './outcome.ts';
import { MOVES_BEHIND, useNoMoves } from './state-move.tsx';
import { baseOf, idOf, otherNeeds } from './trail.ts';
import { useKept } from './kept.ts';

const NONE = still({ is: 'unknown', why: '' });
/** Every open trade and where it ends by itself, and what all of that comes to. `now`: how one of them stands after this review. */
export function Stops({
  now,
  targets = true,
}: {
  now?: { market: MarketId; stop: Dec | null; brings: Dec | null } | undefined;
  targets?: boolean;
}): JSX.Element | null {
  const plug = usePlug(),
    dangers = useLive<readonly Danger[]>(plug.dangers ?? (NONE as never)),
    all = useKnown(plug.positions) ?? [],
    list = useKept([all], () => [...all].sort((a, b) => Number(b.value) - Number(a.value)));
  if (!all.length) return null;
  /** Nobody can say what stands there. A stop that this review sets anew is known without reading the old one. */
  const unread = (p: (typeof all)[number], what: 'stop' | 'target'): boolean =>
    p.guardsRead !== 'known' && !(what === 'stop' && now?.market === p.market && now.stop && now.stop !== p.stop?.trigger);
  /** Of a trade with several stops the one nearest to it is only a part. */
  const makesAt = (p: (typeof all)[number], what: 'stop' | 'target'): Dec | null =>
    (what === 'stop' ? atStops(p, dangers, null)?.own : null) ?? atExit(p[what]);
  const row =
    (what: 'stop' | 'target') =>
    (p: (typeof all)[number]): JSX.Element => {
      const mine = what === 'stop' && now?.market === p.market,
        e = p[what],
        at = mine ? now!.stop : (e?.trigger ?? null),
        brings = mine ? now!.brings : makesAt(p, what),
        blind = unread(p, what),
        noun = what === 'stop' ? stopNoun(p.side) : 'take profit',
        b = baseOf(plug, p.market),
        m = marketsBy(plug).get(p.market) ?? null;
      return (
        <Row
          key={what + p.market}
          id={`${what}s:${p.market}`}
          to={mine ? null : { k: 'exit', id: idOf(plug, p.market), market: p.market, what }}
          face={<Face of={b} share={m?.group === 'stock'} />}
          name={b}
          more={<span className={p.side === 'long' ? 'up' : 'down'}>{p.side}</span>}
          warn={!at && !blind && what === 'stop'}
          a={at ? priced(m, at) : ''}
          b={
            blind ? (
              <span className="old">{at ? 'not checked' : `${noun} not read`}</span>
            ) : at ? (
              <span className={tone(brings)}>{makes(brings)}</span>
            ) : (
              <span className={what === 'stop' ? 'warn' : 'old'}>{`no ${noun}`}</span>
            )
          }
          c={at ? <Away id={p.market} to={at} /> : ''}
        />
      );
    };
  const sum = (what: 'stop' | 'target'): Dec | null => {
    // One that nobody can say is not left out of a sum that claims to be all of them.
    if (what === 'stop' && now?.stop && now.brings === null) return null;
    if (list.some((p) => unread(p, what))) return null;
    // Each in the cents of its own row, or the sum would stand a cent beside them.
    const x = list.map((p) => (what === 'stop' && now?.market === p.market ? now!.brings : makesAt(p, what)));
    return x.some((v) => v !== null) ? x.reduce<Dec>((a, v) => (v === null ? a : add(a, noBetter(v))), '0') : null;
  };
  const sg = 'stop loss',
    pl = 'stop losses';
  const total = (what: 'stop' | 'target'): JSX.Element | null => {
    const v = sum(what);
    return v ? (
      <Fact
        name={what === 'stop' ? `If every ${sg} fires` : 'If every take profit is reached'}
        b={<b className={tone(v)}>{cash(v, true)}</b>}
        c=""
      />
    ) : null;
  };
  return (
    <>
      <Part name={now ? `Then your ${pl}` : `Your ${pl}`} a="price" b="change" c="gap / time" />
      {list.map(row('stop'))}
      {total('stop')}
      {targets ? (
        <>
          <Part name="Your take profits" a="price" b="change" c="gap / time" />
          {list.map(row('target'))}
          {total('target')}
        </>
      ) : null}
    </>
  );
}
/** What else waits for the person, so that one repair leads to the next. */
export function Others({ but, ended = null }: { but: MarketId | null; ended?: MarketId | null }): JSX.Element | null {
  const plug = usePlug();
  useKnown(plug.dangers);
  useKnown(plug.money?.moves);
  const all = otherNeeds(plug, but, ended);
  return all.length ? (
    <>
      <Part name="Also needs you" tone="warn" />
      {all.map((n) => (
        <Row
          key={n.id}
          id={n.id}
          to={n.page}
          face={
            n.market ? <Face of={baseOf(plug, n.market)} share={marketsBy(plug).get(n.market)?.group === 'stock'} /> : <Sign of="between" />
          }
          name={
            <>
              {n.words}
              {n.when ? <small className="under">{n.when}</small> : null}
            </>
          }
          b={n.cost ? <span className="down">{cash(noBetter(`-${n.cost}`))}</span> : ''}
          c=""
        />
      ))}
    </>
  ) : null;
}
/**
 * The nearest things that will happen by themselves. `ended`: the market of a trade that a receipt says is closed. The list may still have that trade from
 * before the press, and its stop and target went with it.
 */
export function Soonest({ most, ended = null }: { most: number; ended?: MarketId | null }): JSX.Element | null {
  const all = useSoon()
    .filter((x) => ended === null || x.market !== ended || x.page.k !== 'exit')
    .slice(0, Math.max(4, most));
  return all.length ? (
    <>
      <Part name="Upcoming" a="price" b="change" c="gap / time" />
      {all.map((x) => (
        <SoonRow key={x.id} x={x} />
      ))}
    </>
  ) : null;
}
export function Moves({ name = 'Transfers' }: { name?: string }): JSX.Element {
  const all = useKnown(usePlug().money?.moves) ?? [],
    none = useNoMoves();
  return (
    <>
      <Part name={name} />
      {all.slice(0, 10).map((m) => (
        <Row
          key={m.id}
          id={`move:${m.id}`}
          to={{ k: 'move', id: m.id }}
          warn={!!m.needs && !m.endedAt}
          face={<Sign of={m.kind === 'send' ? 'person' : m.kind === 'deposit' || m.kind === 'receive' ? 'in' : 'between'} />}
          name={outcomeOf(m).line}
          more={outcomeOf(m).from}
          c={m.endedAt ? whenEnded(m) : m.expected ? <Left to={m.expected} /> : ''}
        />
      ))}
      {!all.length || none === MOVES_BEHIND ? <p className="empty">{none}</p> : null}
    </>
  );
}
/** What went between you and one person before. */
export function Between({ to, name }: { to: string; name: string | null }): JSX.Element {
  // By their address. A search for "Ann" finds Anna too, and one for "May" everything of that month.
  const a = useKnown(usePlug().money?.activity({ what: 'money', text: to })),
    lines = a?.lines.slice(0, 12) ?? [];
  if (!lines.length) return <Moves />;
  return (
    <>
      <Part name={`You and ${name ?? 'this address'}`} b="" c="on" />
      {lines.map((l) => (
        <Row
          key={l.id}
          id={`line:${l.id}`}
          to={{ k: 'line', id: l.id }}
          face={<Sign of="person" />}
          name={l.words}
          b={l.amount ? <span className={tone(l.amount)}>{listed(l.what, l.amount, true)}</span> : ''}
          c={day(l.at)}
        />
      ))}
    </>
  );
}
