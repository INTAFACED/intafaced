import { someRead } from '../../base/known.ts';
import { useReading } from '../first/reading.tsx';
/**
 * The markets on Home that aren't this person's own already. Each says why it stands there: something of theirs waits in it, they follow it, it moves
 * far more than it usually does, or it is how the wider world does. Who owns nothing yet sees what $10 would have become.
 */
import { hasPlace } from '../../base/alerts.ts';
import { calls } from '../../base/calls.ts';
import { toPixel } from '../../base/dec.ts';
import { useEffect, useMemo, useState, type JSX } from 'react';
import { useLive, useNow, usePart } from '../../base/use-live.ts';
import type { Dec, Live, MarketId, Plug } from '../../plug.ts';
import type { Alerts, Asset, Board, PathPoint, Paths } from '../../plug/markets.ts';
import { Away, Face, Moved, Price, useMarket, useOpen, usePlug } from '../columns/kit.tsx';
import { cash } from '../columns/figure.ts';
import { Why } from '../columns/state.tsx';
import { idOf, known } from '../columns/trail.ts';
import { Item } from './home.tsx';
import { Fits, Title } from './parts.tsx';
import { Pane } from './pool.tsx';
import { Small, useSinceTone, type Hand } from './small.tsx';

type Reason = { is: 'alert' | 'order'; market: MarketId; at: Dec } | { is: 'follows' | 'far' | 'ten' } | { is: 'world'; words: string };
interface Tile {
  id: string;
  why: Reason;
}
/** How the wider world does, the plainest first. */
const WORLD: readonly (readonly [id: string, words: string])[] = [
  ['SP500', 'US shares'],
  ['GOLD', 'Metal'],
  ['CL', 'Oil price'],
  ['XYZ100', 'Tech shares'],
  ['EUR', 'Euro in dollars'],
  ['SILVER', 'Metal'],
  ['AAPL', 'US share'],
  ['TSLA', 'US share'],
  ['MSFT', 'US share'],
  ['AMZN', 'US share'],
  ['GOOGL', 'US share'],
  ['META', 'US share'],
  ['MSTR', 'US share'],
  ['COIN', 'US share'],
  ['ZEC', 'Coin'],
  ['BNB', 'Coin'],
  ['LTC', 'Coin'],
];
/** What almost everybody has heard of. */
const HEARD = [
  'BTC',
  'ETH',
  'SOL',
  'GOLD',
  'SP500',
  'AAPL',
  'XRP',
  'DOGE',
  'TSLA',
  'XYZ100',
  'SILVER',
  'CL',
  'BNB',
  'LTC',
  'AMZN',
  'GOOGL',
];
/** Below this a day isn't far from a usual one. */
const FAR = 1.5;

export function choose(plug: Plug, n: number, mine: ReadonlySet<string>, begins: boolean): readonly Tile[] {
  const board = known(plug.daily?.board?.read())?.rows ?? {},
    paths = known(plug.daily?.paths?.('1D').read()),
    asset = (id: string) => known(plug.daily?.asset(id).read()) ?? null,
    out = new Map<string, Tile>(),
    put = (id: string, why: Reason, most: number): void => {
      const a = asset(id);
      if (a && out.size < most && !mine.has(a.id) && !mine.has(a.symbol) && !out.has(a.id)) out.set(a.id, { id: a.id, why });
    };
  const own = Math.max(2, n - 3);
  const followed = () => {
    for (const m of someRead(plug.watchlist.read())) put(idOf(plug, m), { is: 'follows' }, own);
  };
  if (begins) {
    // Skipping the welcome or closing the last position must not replace the person's choices with examples.
    followed();
    for (const id of HEARD) if (board[asset(id)?.id ?? id]?.week) put(id, { is: 'ten' }, n);
  } else {
    // First what is theirs. A little room always stays for what they don't look for themselves.
    const far = (m: MarketId, at: Dec): number => {
      const q = known(plug.quote(m).read());
      return q ? Math.abs(Number(at) / toPixel(q.mark) - 1) : 9;
    };
    const waits = [
      ...(known(plug.daily?.alerts.read())?.list ?? [])
        .filter((x) => hasPlace(x) && !x.on)
        .map((x) => ({ is: 'alert' as const, market: x.market, at: x.price })),
      ...someRead(plug.orders.read()).flatMap((x) => {
        const at = x.trigger ?? x.price;
        return at ? [{ is: 'order' as const, market: x.market, at }] : [];
      }),
    ].sort((a, b) => far(a.market, a.at) - far(b.market, b.at));
    for (const w of waits) put(idOf(plug, w.market), w, own);
    followed();
    const moves = (known(plug.daily?.assets.read()) ?? [])
      .filter(
        (a) =>
          !/ - /.test(a.name ?? '') &&
          board[a.id]?.counts &&
          (!paths || (paths[a.id]?.length ?? 0) >= 8) &&
          Number(board[a.id]!.times ?? 0) >= FAR,
      )
      .sort((a, b) => Number(board[b.id]!.times) - Number(board[a.id]!.times));
    for (const a of moves) put(a.id, { is: 'far' }, n - 2);
  }
  for (const [id, words] of WORLD) put(id, { is: 'world', words }, n);
  if (out.size < n)
    for (const a of [...someRead(plug.daily?.assets.read())]
      .filter((x) => !/ - /.test(x.name ?? '') && toPixel(board[x.id]?.volume ?? '0') > 0)
      .sort((x, y) => toPixel(board[y.id]!.volume!) - toPixel(board[x.id]!.volume!)))
      put(a.id, { is: 'world', words: 'Much traded' }, n);
  return [...out.values()];
}

/** A small screen shows only the first few. Keep orders, alerts and the saved list in the order chosen for them,
 * even when examples filled the grid first. Only the remaining tiles can keep their old places. */
function stay(was: readonly Tile[], next: readonly Tile[]): readonly Tile[] {
  if (was.length !== next.length) return next;
  const start = next.findIndex(({ why }) => why.is !== 'follows' && !('market' in why));
  if (start < 0) return next;
  const before = was.slice(start),
    rest = next.slice(start);
  const fresh = rest.filter((x) => !before.some((w) => w.id === x.id));
  return [...next.slice(0, start), ...before.map((w) => rest.find((x) => x.id === w.id) ?? fresh.shift()!)];
}
/** They are chosen when Home opens and stay for a quarter of an hour, so that nothing changes places under somebody's eyes. */
const STAYS = 15 * 60_000;
const kept = new WeakMap<Plug, { key: string; at: number; assets: readonly Asset[] | null; list: readonly Tile[] }>();
interface Mine {
  many: number;
  mine: ReadonlySet<string>;
  /** Owns nothing and trades nothing yet. */ begins: boolean;
}
/**
 * What a person has comes first. These few are chosen from four hundred markets and their past days, which took more than half of the whole first picture:
 * so that is worked out right after it, unless they were chosen already.
 */
export function Tiles(all: Mine): JSX.Element {
  const plug = usePlug(),
    [turn, itsTurn] = useState(() => kept.has(plug));
  useEffect(() => {
    if (turn) return;
    // The frame shows the first picture, and what follows it is this. Left to a quiet moment it came seconds later, because new prices always went first.
    const go = () => itsTurn(true);
    // a page out of sight has no frames
    let soon = setTimeout(go, 500);
    const frame = requestAnimationFrame(() => {
      clearTimeout(soon);
      soon = setTimeout(go);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(soon);
    };
  }, [turn]);
  return turn ? <Chosen {...all} /> : <Waits many={all.many} />;
}
const Waits = ({ many }: { many: number }): JSX.Element => (
  <div className="watch">
    {Array.from({ length: many }, (_, i) => (
      <Pane as="div" key={i} className="tile" r={8} edge={13} lift={14}>
        <span className="chart-wait">Loading…</span>
      </Pane>
    ))}
  </div>
);
function Chosen({ many: n, mine, begins }: Mine): JSX.Element {
  const reading = useReading();
  const plug = usePlug(),
    open = useOpen(),
    history = useLive(plug.daily?.paths?.('1D') ?? NO_HISTORY),
    paths = known(history),
    b = usePart(plug.daily?.board ?? NEVER, (x) => Object.keys(x.rows).length),
    assets = useLive(plug.daily?.assets ?? (NEVER as never)),
    listed = known(assets),
    al = usePart(plug.daily?.alerts ?? (NEVER as never), (x: Alerts) =>
      x.list
        .filter((y) => hasPlace(y) && !y.on)
        .map((y) => `${y.market}:${y.price}`)
        .sort()
        .join(),
    ),
    orders = usePart(plug.orders, (all) =>
      all
        .map((o) => `${o.market}:${o.trigger ?? o.price}`)
        .sort()
        .join(),
    ),
    wl = usePart(plug.watchlist, (x) => x.join()),
    ready = 'value' in b && 'value' in al && 'value' in wl,
    now = useNow(60_000),
    // Render market tiles as soon as assets/board are ready; alerts and watchlist overlay cleanly when they resolve.
    can = ready || !!listed?.length || (b.is !== 'loading' && assets.is !== 'loading'),
    key = `${n}|${begins}|${'value' in b ? 1 : 0}|${ready}|${[...mine].sort().join()}|${'value' in al ? al.value : ''}|${'value' in orders ? orders.value : ''}|${'value' in wl ? wl.value : ''}`;
  // While there are too few of them, every market that comes in may be one more.
  const grown = 'value' in b ? b.value : 0;
  const list = useMemo(() => {
    void grown;
    if (reading) {
      const held: Tile[] = Array.from(mine).flatMap((id) => {
        const a = known(plug.daily?.asset(id).read());
        return a ? [{ id: a.id, why: { is: 'world' as const, words: reading.borrowed ? 'In account' : 'Yours' } }] : [];
      });
      const more = reading.snapshot
        ? WORLD.flatMap(([id, words]): Tile[] =>
            !mine.has(id) && known(plug.daily?.asset(id).read()) ? [{ id, why: { is: 'world', words } }] : [],
          )
        : choose(plug, n, mine, false);
      return [...new Map([...held, ...more].map((x) => [x.id, x])).values()].slice(0, n);
    }
    if (!can) return [];
    const was = kept.get(plug);
    // A followed market may have become available while the grid was already full, even with the same number listed.
    if (was && was.key === key && was.assets === listed && now - was.at < STAYS) return was.list;
    const next = stay(was?.list ?? [], choose(plug, n, mine, begins));
    if (next.length === n) kept.set(plug, { key, at: now, assets: listed, list: next });
    return next;
  }, [plug, key, now, can, n, mine, begins, grown, listed, reading]);
  if (!can && !reading) return <Waits many={n} />;
  if (!list.length)
    return (
      <Pane className="list-empty" label="Markets">
        <Title opens="markets" press={() => open('', { k: 'markets' })}>
          Markets
        </Title>
        <div className="list">
          <Why
            what="The markets"
            of={[plug.daily?.assets]}
            none={reading?.borrowed ? 'No markets in this account are trading right now.' : 'No market of yours is traded right now.'}
          />
        </div>
      </Pane>
    );
  return (
    <div className="watch">
      {list.map((x) => (
        <One key={x.id} tile={x} path={paths?.[x.id]} unavailable={history.is === 'unknown'} />
      ))}
    </div>
  );
}
const NEVER: Live<Board> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
const MISSING = { is: 'unknown', why: 'No chart history' } as const;
const NO_HISTORY: Live<Paths> = { read: () => MISSING, watch: () => () => {} };
/** While the mouse is on its chart, its own figures say what was then: the price, how far that was from a day ago, and when. */
function One({
  tile: { id, why },
  path,
  unavailable,
}: {
  tile: Tile;
  path: readonly PathPoint[] | undefined;
  unavailable: boolean;
}): JSX.Element | null {
  const plug = usePlug(),
    a = known(plug.daily?.asset(id).read()),
    m = useMarket(a?.main),
    ink = useSinceTone(a?.main ?? ''),
    [then, hand] = useState<Hand | null>(null);
  if (!a) return null;
  const name = calls(a);
  return (
    <Pane as="div" className="tile" r={8} edge={13} lift={14}>
      <Item to={{ k: 'coin', id }}>
        <span className="t-top">
          <span className="t-name">
            <Face of={a.symbol} share={a.group === 'stock'} />
            <b data-least={name.least}>
              <Fits of={name.of} short={name.brief} least={name.least} />
            </b>
          </span>
          {then ? <span className={then.tone}>{then.change}</span> : <Moved id={a.main} />}
        </span>
        <Small path={path} m={m} kind="tile" tone={ink} waits={'market' in why ? Number(why.at) : undefined} hand={hand} />
        <span className="chart-wait">{unavailable ? 'Chart unavailable' : 'Waiting for history'}</span>
        <span className="t-foot">
          {then ? (
            <>
              <span>{then.price || '–'}</span>
              <small>{then.at === 'now' ? 'now' : `at ${then.at}`}</small>
            </>
          ) : why.is === 'ten' ? (
            <Ten id={id} />
          ) : (
            <>
              <Price id={a.main} />
              <small>
                {'market' in why ? (
                  <>
                    {why.is === 'alert' ? 'Alert' : 'Order'} <Away id={why.market} to={why.at} /> away
                  </>
                ) : 'words' in why ? (
                  why.words
                ) : why.is === 'far' ? (
                  <Times id={id} />
                ) : (
                  'In your watchlist'
                )}
              </small>
            </>
          )}
        </span>
      </Item>
    </Pane>
  );
}
function Times({ id }: { id: string }): JSX.Element {
  const k = usePart(usePlug().daily?.board ?? NEVER, (b) => {
      const t = Number(b.rows[id]?.times ?? 0);
      return t ? t.toFixed(1) : '';
    }),
    t = 'value' in k ? k.value : '';
  return <Fits of={t ? `${t}× a usual day` : 'Moves a lot'} short={t ? `${t}× usual` : 'Moves a lot'} />;
}
/** What it would be worth now if this many dollars had gone into it a week ago. */
const TEN = 10;
function Ten({ id }: { id: string }): JSX.Element {
  const k = usePart(usePlug().daily?.board ?? NEVER, (b) => {
      const w = b.rows[id]?.week;
      return w ? (TEN * (1 + Number(w))).toFixed(2) : '';
    }),
    v = 'value' in k ? k.value : '';
  return (
    <>
      <span>{v ? cash(v) : '–'}</span>
      <small>from {cash(String(TEN)).split('.')[0]} last week</small>
    </>
  );
}
