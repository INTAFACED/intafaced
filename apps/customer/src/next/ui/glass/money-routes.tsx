/**
 * The routes money can take, drawn over the picture: a hairline for each direction, with what it costs and how long it takes. Under the hand a route
 * becomes light from where to where and says itself in one sentence; a press sets the form to it. Money that is on its way stands on its route where
 * it really is. Nothing here moves by itself, and no clock runs unless money does.
 */
import { cmp, isZero } from '../../base/dec.ts';
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type JSX } from 'react';
import type { Move, Somebody, Way as Road } from '../../plug/money.ts';
import { useKnown, useOpen, usePlug, useSomeRead } from '../columns/kit.tsx';
import { carried } from '../../base/carried.ts';
import type { Page } from '../columns/trail.ts';
import { deliveryOf, paysNetwork, sumIn } from '../columns/outcome.ts';
import { secs } from './cost-rows.ts';
import type { Plan } from './money-form.tsx';
import { along, arrow, lay, marks, type End, type Lines, type Slot, type Track } from './money-lines.ts';
import { useKept, useOnLayout } from '../columns/kept.ts';
import { usePay } from '../pay/here.ts';

const NAMES: Record<End, string> = {
  trading: 'trading',
  wallet: 'your wallet',
  spending: 'spending',
  savings: 'savings',
  protected: 'protected money',
  ideas: 'your ideas and copies',
  orders: 'your wallet for orders',
  outside: 'outside',
  somebody: 'somebody',
};
const cap = (w: string): string => w.charAt(0).toUpperCase() + w.slice(1),
  still = (): boolean => matchMedia('(prefers-reduced-motion:reduce)').matches;
/** `named`: people are paid by name there, and the line says so, so it leads to that and never to the form for an address. */
const pageOf = (from: End, to: End, named: boolean): Page =>
  from === 'outside'
    ? { k: 'add' }
    : to === 'somebody'
      ? { k: named && from === 'wallet' ? 'pay' : 'people' }
      : ({ k: 'shift', from, to } as Page);
/** Money that arrived stays at its end for a moment, so that nobody has to wonder where it went. */
const STAYS = 4000;

/** Beside a time there is room for a sum and no more: then only the whole sentence names the network. */
const costs = (w: Road, byName: boolean): string =>
  byName
    ? w.weSend
      ? 'free'
      : 'free by name'
    : w.fee === null
      ? 'cost ?'
      : !isZero(w.fee)
        ? sumIn(w.asset, w.fee)
        : !paysNetwork(w)
          ? 'free'
          : w.takes
            ? ''
            : 'network fee';
/** A way that is shut for another reason than an empty place. An empty place is only quieter: its figures still count. */
const shut = (w: Road): boolean => !!w.off && w.most !== null && cmp(w.most, '0') > 0;
function sentence(w: Road, byName: boolean): [string, string] {
  if (w.off) return ['', w.off.words];
  // Whoever is paid by their name gets all of it, and we pay the network. Only an address outside costs what the network takes.
  if (byName)
    return ['Paying somebody by name', `is free.${w.weSend ? ' So is an address' : ' To an address you pay only the network fee'}`];
  const what =
      w.from === 'outside'
        ? 'Bringing money in'
        : w.to === 'somebody'
          ? w.from === 'wallet'
            ? 'Sending to somebody'
            : `Sending from ${NAMES[w.from]}`
          : `${cap(NAMES[w.from])} to ${NAMES[w.to]}`,
    takes = w.takes ? secs(w.takes) : null;
  return [
    what,
    w.fee === null
      ? `has an unknown fee${takes ? ` and takes ${takes}` : ''}`
      : `${!isZero(w.fee) ? `costs ${sumIn(w.asset, w.fee)}` : paysNetwork(w) ? 'costs only the network fee' : 'is free'}${takes ? ` and takes ${takes}` : ''}`,
  ];
}
/** Large sums leave their empty cents away, so that they always fit beside their line. */
const sum = (m: Move): string => {
  const t = sumIn(m.asset, carried(m));
  return t.length > 10 ? t.replace(/\.00$/, '') : t;
};
const left = (ms: number): string =>
  ms <= 0
    ? 'any moment'
    : ms < 60_000
      ? `in ${Math.ceil(ms / 1000)} s`
      : ms < 3_600_000
        ? `in ${Math.ceil(ms / 60_000)} min`
        : ms < 48 * 3_600_000
          ? `in ${Math.round(ms / 3_600_000)} h`
          : `in ${Math.round(ms / 86_400_000)} days`;
const ASKED: Record<string, string> = { code: 'your code', signature: 'sign it', 'go on': 'confirmation needed' };
const state = (m: Move): string =>
  m.needs
    ? ASKED[m.needs.what]!
    : m.state === 'arrived'
      ? 'arrived'
      : m.state === 'asking'
        ? 'unconfirmed'
        : m.expected
          ? left(m.expected - Date.now())
          : 'on its way';
function told(m: Move): [string, string] {
  const to = ('name' in m.to && m.to.name) || (m.to.where === 'somebody' ? 'somebody' : NAMES[m.to.where]);
  const got = deliveryOf(m);
  return [
    (m.state === 'arrived' ? got : null) ?? sumIn(m.asset, carried(m)),
    m.needs
      ? `to ${to} waits for ${m.needs.what === 'code' ? 'your code' : m.needs.what === 'signature' ? 'your signature' : 'you'}`
      : m.state === 'arrived'
        ? got === null
          ? `arrived ${m.to.where === 'somebody' ? `at ${to}’s address` : `in ${to}`}. Received amount unknown`
          : `arrived ${m.to.where === 'somebody' ? `at ${to}’s address` : `in ${to}`}`
        : m.state === 'asking'
          ? `to ${to}: unconfirmed`
          : `is on its way to ${to}${m.expected ? `, ${left(m.expected - Date.now())}` : ''}`,
  ];
}

/** Lays the lines again when a card changes its size or its place, or joins the others (`spends`). Deferred past Frame 1 since routes animate in after 300ms. */
function useLines(box: React.RefObject<HTMLElement | null>, spends: boolean): Lines | null {
  const [lines, set] = useState<Lines | null>(null);
  useOnLayout([spends], () => {
    const flow = box.current?.parentElement;
    if (!flow) return;
    let was = '',
      o: ResizeObserver | null = null;
    const read = (): void => {
      const l = lay(flow),
        now = JSON.stringify(l);
      if (now !== was) {
        was = now;
        set(l);
      }
    };
    const raf = requestAnimationFrame(() => {
      o = new ResizeObserver(read);
      o.observe(flow);
      for (const el of flow.querySelectorAll('.pane')) o.observe(el);
      read();
      flow.addEventListener('animationend', read);
    });
    return () => {
      cancelAnimationFrame(raf);
      o?.disconnect();
      flow.removeEventListener('animationend', read);
    };
  });
  return lines;
}
/** Every open move, and for a moment whatever arrived while the person looked. `left`: the one that has just gone out. */
function useMoves(): { all: readonly Move[]; gone: Move | null; done(): void } {
  const moves = useKnown(usePlug().money?.moves),
    seen = useRef<Map<string, Move['state']> | null>(null),
    landed = useRef(new Map<string, number>()),
    [gone, go] = useState<Move | null>(null),
    [, again] = useState(0);
  useEffect(() => {
    // One that landed long ago is told as open until its list is read: from there on it is watched, or it would land again at every visit.
    if (!moves || moves.some((m) => m.unread)) return;
    const was = seen.current;
    seen.current = new Map(moves.map((m) => [m.id, m.state]));
    if (!was) return;
    const out = moves.find((m) => m.state === 'moving' && was.get(m.id) !== 'moving');
    if (out) go(out);
    const here = moves.filter((m) => m.state === 'arrived' && was.has(m.id) && was.get(m.id) !== 'arrived');
    if (!here.length) return;
    for (const m of here) landed.current.set(m.id, Date.now());
    again((n) => n + 1);
    setTimeout(() => {
      for (const m of here) landed.current.delete(m.id);
      again((n) => n + 1);
    }, STAYS);
  }, [moves]);
  return {
    all: (moves ?? []).filter((m) => (!m.endedAt && !m.unread) || landed.current.has(m.id)),
    gone,
    done: useCallback(() => go(null), []),
  };
}

interface Props {
  plan: Plan;
  /** The person the form is set to, or the one under the hand. */ who: string | null;
  /** While something is pulled out of a place: from where, and over what it is. */ /** That person is under the hand, so the route to them is what is asked for. */ near: boolean;
  pull: { from: End; to: End | null } | null;
  people: readonly Somebody[];
  /** Whether the card of Spending stands there. */ spends: boolean;
}
export function Routes({ plan, who, near, pull, people, spends }: Props): JSX.Element {
  const box = useRef<HTMLDivElement>(null),
    lines = useLines(box, spends),
    plug = usePlug(),
    open = useOpen(),
    named = !!usePay(),
    ways = useSomeRead(plug.money?.ways),
    { all, gone, done } = useMoves(),
    [hot, warm] = useState<{ id: string; move: string | null; y: number; row: HTMLElement | null } | null>(null);
  // A wallet without the coin of its network can't send to an address. Paying somebody by name takes none of it, so that way is open.
  const opens = (w: Road): Road => (named && w.from === 'wallet' && w.to === 'somebody' && shut(w) ? { ...w, off: null } : w),
    roads = useKept([ways, named], () => new Map(ways.filter((w) => w.asset === 'USDC').map((w) => [`${w.from}>${w.to}`, opens(w)]))),
    on = (t: Track): Move[] =>
      all
        .filter((m) => m.from.where === t.from && m.to.where === t.to)
        .sort((a, b) => Number(!!b.needs) - Number(!!a.needs) || (a.expected ?? 9e15) - (b.expected ?? 9e15));
  const rowOf = (address: string | null): string | null => people.find((p) => p.address === address)?.id ?? null;
  const tell = (e: React.SyntheticEvent): void => {
    const el = (e.target as Element).closest<HTMLElement>('[data-route]');
    if (!el) {
      warm(null);
      return;
    }
    const id = el.dataset['route']!,
      t = lines?.tracks.find((x) => x.id === id),
      move = el.dataset['move'] ?? null;
    warm((o) => (o?.id === id && o.move === move ? o : { id, move, ...free(box.current!, t?.says.y ?? 0) }));
  };
  const row = hot?.row ?? null,
    there = hot && lines ? `${hot.id}${hot.move}` : null;
  useLayoutEffect(() => {
    // Only what lies under the sentence steps back.
    const p = box.current?.querySelector('.r-says:not(.here)')?.getBoundingClientRect();
    if (!row || !there || !p) return;
    const under = ((row.children.length ? [...row.children] : [row]) as HTMLElement[]).filter((x) => {
      const b = x.getBoundingClientRect();
      return b.right > p.x - 4 && b.x < p.right + 4;
    });
    for (const x of under) x.dataset['gives'] = '';
    return () => {
      for (const x of under) delete x.dataset['gives'];
    };
  }, [row, there]);
  return (
    <div
      className={`routes${hot || near ? ' asked' : ''}${pull ? ' pulled' : ''}`}
      ref={box}
      onPointerOver={tell}
      onPointerLeave={() => warm(null)}
      onFocus={tell}
      onBlur={() => warm(null)}
    >
      {lines ? (
        <>
          <svg width={lines.w} height={lines.h} style={{ '--line': `${lines.hair}px` } as CSSProperties}>
            {lines.tracks.map((t) => {
              const road = roads.get(t.id),
                moves = on(t);
              if (!road && !moves.length) return null;
              const picked = plan.from === t.from && plan.to === t.to,
                aimed = !!pull && pull.from === t.from && pull.to === t.to,
                asked = hot ? hot.id === t.id : near && t.id === 'wallet>somebody' && !pull,
                runs = gone?.from.where === t.from && gone.to.where === t.to,
                one = t.to === 'somebody' ? (rowOf(runs ? (gone!.to as { address: string }).address : null) ?? who) : null;
              return (
                <g
                  key={t.id}
                  className={`rt${picked ? ' picked' : ''}${asked || aimed ? ' lit' : ''}${pull && !aimed ? (pull.from === t.from && t.to !== 'outside' ? ' may' : ' cannot') : ''}${runs ? ' runs' : ''}${road?.off ? (shut(road) ? ' shut' : ' empty') : ''}${moves.length ? ` busy${moves[0]!.needs ? ' held' : ''}` : ''}`}
                >
                  <Line t={t} takes={road?.takes ?? null} who={one} moves={moves} />
                  {road ? <path className="r-hit" d={t.d} data-route={t.id} onClick={() => open('', pageOf(t.from, t.to, named))} /> : null}
                </g>
              );
            })}
          </svg>
          {lines.tracks.map((t) => {
            const road = roads.get(t.id),
              moves = on(t);
            return road || moves.length ? (
              <Words
                key={t.id}
                t={t}
                road={road}
                byName={named && t.id === 'wallet>somebody'}
                moves={moves}
                picked={plan.from === t.from && plan.to === t.to}
                lit={hot?.id === t.id}
                runs={gone?.from.where === t.from && gone.to.where === t.to}
                press={() => open('', pageOf(t.from, t.to, named))}
                look={(id) => open('', { k: 'move', id })}
              />
            ) : null;
          })}
          {hot ? (
            <Says
              t={lines.tracks.find((t) => t.id === hot.id)}
              y={hot.y}
              road={roads.get(hot.id)}
              byName={named && hot.id === 'wallet>somebody'}
              move={all.find((m) => m.id === hot.move)}
            />
          ) : null}
          {gone ? (
            <Run
              key={gone.id}
              m={gone}
              d={(() => {
                const t = lines.tracks.find((x) => x.from === gone.from.where && x.to === gone.to.where),
                  id = gone.to.where === 'somebody' ? rowOf((gone.to as { address: string }).address) : null;
                return t ? (t.tips.find((x) => x.who === id) ?? t.tips.at(-1)!).d : null;
              })()}
              done={done}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** The line, its ring, its arrow and its scale of time; and on it, where it really is, the money. */
const Line = memo(function Line({
  t,
  takes,
  who,
  moves,
}: {
  t: Track;
  takes: number | null;
  who: string | null;
  moves: readonly Move[];
}): JSX.Element {
  const one = t.tips.find((x) => x.who && x.who === who),
    last = t.tips.at(-1)!,
    own = one ? [one] : t.tips,
    way = useRef<SVGPathElement>(null),
    scale = useRef<SVGPathElement>(null),
    first = moves[0],
    from = first?.startedAt ?? 0,
    till = first?.expected ?? 0;
  const span = first && !first.needs && till ? (till - from) / 1000 : (takes ?? 0);
  useLayoutEffect(() => {
    if (way.current && scale.current) scale.current.setAttribute('d', marks(way.current, span));
  }, [t.d, span, one?.d]);
  return (
    <>
      <path className="r-scale" ref={scale} />
      {moves.length ? null : <path className="r-line" d={t.d} />}
      <path className="r-way" ref={way} d={(one ?? (t.tips.length > 1 ? t.tips[0]! : last)).d} />
      {moves.map((m, i) => (
        <Load
          key={m.id}
          m={m}
          d={(t.tips.find((x) => x.who && x.who === who) ?? (t.tips.length > 1 ? t.tips[0]! : last)).d}
          rest={t.tips.length > 1 ? t.d : null}
          first={i === 0}
        />
      ))}
      {own.map((x) => (
        <path key={x.d} className="r-light" d={x.d} pathLength={1} />
      ))}
      <circle className="r-ring" cx={t.start[0]} cy={t.start[1]} r={2.25} />
      {t.tips.map((x) => (
        <path key={x.d} className={`r-tip${own.includes(x) ? ' own' : ''}`} d={arrow(x.at, x.to)} />
      ))}
    </>
  );
});

/** Money on its route. How far it is comes from when it left and when it is due; without that it stands in the middle and says so. */
function Load({
  m,
  d,
  rest,
  first,
}: {
  m: Move;
  d: string;
  /** The other branches, which stay as they are. */ rest: string | null;
  first: boolean;
}): JSX.Element {
  const g = useRef<SVGGElement>(null),
    way = useRef<SVGPathElement>(null),
    waits = !!m.needs,
    half = m.now.where !== m.from.where && waits;
  useLayoutEffect(() => {
    const p = way.current!,
      el = g.current!,
      [, went, ahead] = el.querySelectorAll<SVGPathElement>('path'),
      put = (): number => {
        const now = Date.now(),
          done = waits
            ? half
              ? 0.5
              : 0
            : m.state === 'arrived'
              ? 1
              : m.expected && m.state === 'moving'
                ? Math.max(0, Math.min(1, (now - m.startedAt) / Math.max(1, m.expected - m.startedAt)))
                : 0.5,
          n = p.getTotalLength(),
          at = waits && !half ? Math.min(12, n / 5) : Math.max(8, Math.min(n - 3, along(p, done))),
          q = p.getPointAtLength(at),
          next = p.getPointAtLength(Math.min(n, at + 1)),
          turn = (Math.atan2(next.y - q.y, next.x - q.x) * 180) / Math.PI;
        el.querySelector('.r-load')!.setAttribute('transform', `translate(${q.x} ${q.y}) rotate(${at >= n - 1 ? 0 : turn})`);
        went!.setAttribute('stroke-dasharray', `${Math.max(0, at - 5)} 99999`);
        if (ahead) ahead.setAttribute('d', first ? cut(p, at + (waits ? 9 : 5)) : '');
        return n;
      };
    const n = put();
    if (waits || m.state !== 'moving' || !m.expected) return;
    // Half a pixel at a time: as calm as the money itself, and nothing is drawn in between.
    const every = Math.min(1000, Math.max(33, (m.expected - m.startedAt) / Math.max(1, n * 2)));
    const c = setInterval(() => {
      if (!document.hidden) put();
    }, every);
    return () => clearInterval(c);
  }, [d, m.state, m.expected, m.startedAt, waits, half, first]);
  return (
    <g ref={g} className={`r-on${waits ? ' waits' : ''}${m.state === 'asking' ? ' lost' : ''}`}>
      <path className="r-way" ref={way} d={d} />
      {<path className="r-went" d={d} />}
      <path className="r-ahead" />
      {rest && first ? <path className="r-line" d={rest} /> : null}
      <g className="r-load">
        <circle r={waits ? 2.75 : 3} />
        {waits ? <path className="r-stop" d="M8 -5v10" /> : null}
      </g>
    </g>
  );
}
/** What is left of a line from there on. */
function cut(p: SVGPathElement, at: number): string {
  const n = p.getTotalLength();
  if (at >= n) return '';
  let d = '';
  const steps = Math.max(1, Math.ceil((n - at) / 3));
  for (let i = 0; i <= steps; i++) {
    const q = p.getPointAtLength(at + ((n - at) * i) / steps);
    d += `${i ? 'L' : 'M'}${q.x.toFixed(2)} ${q.y.toFixed(2)}`;
  }
  return d;
}

const at = (s: Slot): CSSProperties => ({ left: s.x, width: s.w, top: s.y });
/** The figures above a line, and below it the money that is on it. */
function Words({
  t,
  road,
  byName,
  moves,
  picked,
  lit,
  runs,
  press,
  look,
}: {
  t: Track;
  road: Road | undefined;
  /** People are paid by their name there. */ byName: boolean;
  moves: readonly Move[];
  picked: boolean;
  lit: boolean;
  /** The amount is just going its way, so it isn't written here yet. */ runs: boolean;
  press(): void;
  look(id: string): void;
}): JSX.Element {
  const m = moves[0],
    cls = `${picked ? ' picked' : ''}${lit ? ' lit' : ''}${road?.off && !shut(road) ? ' empty' : ''}`;
  return (
    <>
      {road ? (
        <button
          type="button"
          className={`r-figs${t.upright ? ' upright' : ''}${m && t.upright ? ' two' : ''}${m && t.tight ? ' below' : ''}${t.stacked ? (m ? ' only' : ' stacked') : ''}${runs ? ' soon' : ''}${cls}`}
          style={at(t.over)}
          data-route={t.id}
          data-open
          aria-label={sentence(road, byName).join(' ').trim()}
          aria-pressed={picked}
          onClick={press}
        >
          {shut(road) ? (
            <b>closed</b>
          ) : (
            <>
              <b>{costs(road, byName)}</b>
              {road.takes ? <span>{secs(road.takes)}</span> : null}
            </>
          )}
        </button>
      ) : null}
      {m ? <Money m={m} more={moves.length - 1} t={t} runs={runs} look={look} /> : null}
    </>
  );
}
/** The amount and the time that is left. It moves with the money, but never out of its place. */
function Money({ m, more, t, runs, look }: { m: Move; more: number; t: Track; runs: boolean; look(id: string): void }): JSX.Element {
  const waits = !!m.needs,
    short = !t.upright,
    back = t.start[0] > t.tips[0]!.at[0];
  const [now, tick] = useState(() => state(m));
  useEffect(() => {
    tick(state(m));
    if (waits || m.state !== 'moving' || !m.expected) return;
    const c = setInterval(() => tick(state(m)), 1000);
    return () => clearInterval(c);
  }, [m, waits]);
  const done = waits
      ? 0
      : m.state === 'arrived'
        ? 1
        : m.expected && m.state === 'moving'
          ? Math.max(0, Math.min(1, (Date.now() - m.startedAt) / Math.max(1, m.expected - m.startedAt)))
          : 0.5,
    p = !short ? 0 : (back ? 1 - done : done) * 100;
  return (
    <button
      type="button"
      className={`r-sum${waits ? ' waits' : ''}${t.upright ? ' upright' : ''}${t.tight ? ' above' : ''}${runs ? ' soon' : ''}`}
      style={at(t.under)}
      data-route={t.id}
      data-move={m.id}
      aria-label={told(m).join(' ')}
      onClick={() => look(m.id)}
    >
      <span style={{ left: `${p}%`, translate: `${-p}% 0`, textAlign: p > 66 ? 'right' : p > 33 ? 'center' : 'left' }}>
        <b>{sum(m)}</b>
        <i>
          {now}
          {more > 0 ? `, +${more}` : ''}
        </i>
      </span>
    </button>
  );
}
/** A sentence takes the place of one whole line of the wallet, or of none: it never cuts through letters. */
function free(box: HTMLElement, y: number): { y: number; row: HTMLElement | null } {
  const flow = box.parentElement!,
    f = flow.getBoundingClientRect(),
    z = f.width / (flow.offsetWidth || 1) || 1;
  let far = 40,
    row: HTMLElement | null = null,
    to = y;
  for (const el of flow.querySelectorAll<HTMLElement>('.wallet :is(.v-coin,.v-none)')) {
    const b = el.getBoundingClientRect(),
      m = (b.y + b.height / 2 - f.y) / z;
    if (Math.abs(m - y) < far) {
      far = Math.abs(m - y);
      row = el;
      to = m;
    }
  }
  return { y: to, row };
}
/** The sentence of the route under the hand. It unfolds on the wallet's side of the line, so that the line and its figures stay free. */
function Says({
  t,
  y,
  road,
  byName,
  move,
}: {
  t: Track | undefined;
  y: number;
  road: Road | undefined;
  byName: boolean;
  move: Move | undefined;
}): JSX.Element | null {
  if (!t || (!road && !move)) return null;
  const [b, rest] = move ? told(move) : sentence(road!, byName),
    s = t.says;
  return (
    <p
      key={t.id}
      className={`r-says ${s.side}`}
      style={{ top: s.side === 'here' ? s.y : y, left: s.x, maxWidth: `calc(100% - ${s.x}px)` }}
      aria-hidden
    >
      {s.side === 'here' ? (
        // Beside its own line there is one line of room: without room for both, the name goes and the cost stays. The style turns the two around.
        <>
          <span>{rest}</span>
          {b ? <b>{b}</b> : null}
        </>
      ) : (
        <>
          {b ? <b>{b} </b> : null}
          {rest}
        </>
      )}
    </p>
  );
}
/** The amount goes its way once, when it has really gone out. Then it stands where it is. */
function Run({ m, d, done }: { m: Move; d: string | null; done(): void }): JSX.Element | null {
  const el = useRef<HTMLElement>(null);
  useOnLayout([], () => {
    const x = el.current;
    if (!x || !d || still()) {
      done();
      return;
    }
    const a = x.animate(
      [
        { offsetDistance: '0%', opacity: 0 },
        { opacity: 1, offset: 0.12 },
        { opacity: 1, offset: 0.86 },
        { offsetDistance: '100%', opacity: 0 },
      ],
      { duration: 760, easing: 'cubic-bezier(.45,.05,.2,1)' },
    );
    a.onfinish = done;
    return () => {
      a.onfinish = null;
      a.cancel();
    };
  });
  return d ? (
    <b className="r-run" ref={el} style={{ offsetPath: `path("${d}")` }}>
      {sum(m)}
    </b>
  ) : null;
}
