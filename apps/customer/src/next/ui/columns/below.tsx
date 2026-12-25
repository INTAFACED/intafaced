/** What stands under a form or a review: never decoration, always what helps to decide there. */
import { type JSX } from 'react';
import { add } from '../../base/dec.ts';
import { atExit } from '../../base/exits.ts';
import type { Dec, MarketId } from '../../plug.ts';
import type { Alert } from '../../plug/markets.ts';
import { listed } from './cents.ts';
import { SoonRow, soon } from './home.tsx';
import {
  Away,
  Fact,
  Face,
  Part,
  Row,
  Sign,
  cash,
  hour,
  day,
  marketsBy,
  many,
  priced,
  tone,
  useKnown,
  usePlug,
  when,
  Left,
} from './kit.tsx';
import { outcomeOf } from './outcome.ts';
import { baseOf, idOf, needs } from './trail.ts';
import { useKept } from './kept.ts';

/** Every open trade and where it ends by itself, and what all of that comes to. `now`: how one of them stands after this review. */
export function Stops({
  now,
  targets = true,
}: {
  now?: { market: MarketId; stop: Dec | null; brings: Dec | null } | undefined;
  targets?: boolean;
}): JSX.Element | null {
  const plug = usePlug(),
    all = useKnown(plug.positions) ?? [],
    list = useKept([all], () => [...all].sort((a, b) => Number(b.value) - Number(a.value)));
  if (!all.length) return null;
  const row =
    (what: 'stop' | 'target') =>
    (p: (typeof all)[number]): JSX.Element => {
      const mine = what === 'stop' && now?.market === p.market,
        e = p[what],
        at = mine ? now!.stop : (e?.trigger ?? null),
        brings = mine ? now!.brings : atExit(e),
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
          warn={!at && what === 'stop'}
          a={at ? priced(m, at) : ''}
          b={
            at ? (
              <span className={tone(brings)}>{cash(brings, true)}</span>
            ) : (
              <span className={what === 'stop' ? 'warn' : 'old'}>{`no ${what}`}</span>
            )
          }
          c={at ? <Away id={p.market} to={at} /> : ''}
        />
      );
    };
  const sum = (what: 'stop' | 'target'): Dec | null => {
    // One that nobody can say is not left out of a sum that claims to be all of them.
    if (what === 'stop' && now?.stop && now.brings === null) return null;
    const x = list.map((p) => (what === 'stop' && now?.market === p.market ? now!.brings : atExit(p[what])));
    return x.some((v) => v !== null) ? x.reduce<Dec>((a, v) => (v === null ? a : add(a, v)), '0') : null;
  };
  const total = (what: 'stop' | 'target'): JSX.Element | null => {
    const v = sum(what);
    return v ? (
      <Fact
        name={what === 'stop' ? 'If every stop fires' : 'If every target is reached'}
        b={<b className={tone(v)}>{cash(v, true)}</b>}
        c=""
      />
    ) : null;
  };
  return (
    <>
      <Part name={now ? 'Then your stops' : 'Your stops'} a="at" b="from now" c="away" />
      {list.map(row('stop'))}
      {total('stop')}
      {targets ? (
        <>
          <Part name="Your targets" a="at" b="from now" c="away" />
          {list.map(row('target'))}
          {total('target')}
        </>
      ) : null}
    </>
  );
}
/** What else waits for the person, so that one repair leads to the next. */
export function Others({ but }: { but: MarketId | null }): JSX.Element | null {
  const plug = usePlug();
  useKnown(plug.dangers);
  useKnown(plug.money?.moves);
  const all = needs(plug).filter((n) => n.market !== but || !but);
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
          name={n.words}
          more={n.when}
          b={n.cost ? <span className="down">{cash(`-${n.cost}`)}</span> : ''}
          c=""
        />
      ))}
    </>
  ) : null;
}
/** The nearest things that will happen by themselves. */
export function Soonest({ most }: { most: number }): JSX.Element | null {
  const plug = usePlug();
  useKnown(plug.orders);
  useKnown(plug.positions);
  useKnown(plug.quotes);
  const all = soon(plug).slice(0, Math.max(4, most));
  return all.length ? (
    <>
      <Part name="Comes next" a="at" b="from now" c="away" />
      {all.map((x) => (
        <SoonRow key={x.id} x={x} />
      ))}
    </>
  ) : null;
}
export function Moves({ name = 'Money you moved' }: { name?: string }): JSX.Element {
  const all = useKnown(usePlug().money?.moves) ?? [];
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
          c={m.endedAt ? when(m.endedAt) : m.expected ? <Left to={m.expected} /> : ''}
        />
      ))}
      {!all.length ? <p className="empty">No money has moved yet.</p> : null}
    </>
  );
}
/** What went between you and one person before. */
export function Between({ to, name }: { to: string; name: string | null }): JSX.Element {
  const a = useKnown(usePlug().money?.activity({ what: 'money', text: name ?? to })),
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
function alertStateWords(x: Pick<Alert, 'state' | 'why'>): string {
  switch (x.state) {
    case 'watching':
      return '';
    case 'blind':
      return x.why ?? 'can’t watch now';
    case 'rang':
      return 'rang';
    case 'paused':
      return 'paused';
    case 'stopped':
      return 'stopped';
    case 'ended':
      return 'ended';
    default: {
      const neverState: never = x.state;
      return neverState;
    }
  }
}

export function Bells(): JSX.Element | null {
  const plug = usePlug(),
    all = useKnown(plug.daily?.alerts)?.list ?? [];
  return all.length ? (
    <>
      <Part name="Your alerts" a="at" c="away" />
      {all.slice(0, 16).map((x) => {
        const b = baseOf(plug, x.market),
          m = marketsBy(plug).get(x.market) ?? null,
          on = x.state === 'watching',
          about = x.on
            ? x.on.what === 'move'
              ? 'a big day'
              : x.on.what === 'funding'
                ? 'dear to hold'
                : 'near liquidation'
            : x.note
              ? `“${x.note}”`
              : '',
          state = alertStateWords(x);
        return (
          <Row
            key={x.id}
            id={`bell:${x.id}`}
            press={() => void plug.daily!.alerts.remove(x.id)}
            title="Take it away"
            warn={x.state === 'blind'}
            face={<Face of={b} share={m?.group === 'stock'} />}
            name={b}
            more={state ? (about ? `${about} · ${state}` : state) : about}
            {...(x.on ? {} : { a: priced(m, x.price) })}
            c={
              x.on ? (
                ''
              ) : on ? (
                <Away id={x.market} to={x.price} />
              ) : x.state === 'rang' && x.rang ? (
                <span className="old">{when(x.rang.at)}</span>
              ) : (
                ''
              )
            }
          />
        );
      })}
      <p className="empty">Press one to take it away.</p>
    </>
  ) : null;
}
export { Fact, hour, many };
