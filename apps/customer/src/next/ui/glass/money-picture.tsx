/**
 * Where the money lies and how it flows. Three vessels of one liquid: the amount of liquid in each is the amount of money in it, in the colours of
 * what it is made of. Between them run the routes money can take (money-routes.tsx), and on them whatever is on its way. Press a route, or pull from
 * one place to another, and the form beside it is filled in.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type ReactNode,
} from 'react';
import { add, toPixel } from '../../base/dec.ts';
import type { Dec, Holding } from '../../plug.ts';
import type { Place, Way as Road, Where } from '../../plug/money.ts';
import { SPENDING_STAYS, placesOf } from '../columns/can.ts';
import { useGap, useWhy } from '../columns/state.tsx';
import { Face, Price, Sign, cash, day, many, marketsBy, pct, tone, useKnown, useOpen, usePlug, useSize } from '../columns/kit.tsx';
import { sharesOf } from '../columns/home.tsx';
import { baseOf, coinOf, idOf, known } from '../columns/trail.ts';
import { Offers } from './home.tsx';
import { shadeOf, useLook } from './tone.ts';
import { Basin, rgb, spread, type Body, type Layer } from './money-basin.ts';
import { Copy, Dot, NAME, SIGN, short, type Plan } from './money-form.tsx';
import type { End } from './money-lines.ts';
import { Routes } from './money-routes.tsx';
import { Way } from './parts.tsx';
import { Pane } from './pool.tsx';

const BasinIs = createContext<Basin | null>(null);
/** The shades of the tone, as liquid: each coin keeps the shade it has in every other picture. */
interface Inks {
  usd: Layer['rgb'];
  grey: Layer['rgb'];
  light: Layer['rgb'];
  of(asset: string): Layer['rgb'];
}
function useInks(): Inks {
  const plug = usePlug(),
    l = useLook(),
    ids = [...new Set([...sharesOf(plug).map((x) => x.id), ...(known(plug.positions.read()) ?? []).map((p) => baseOf(plug, p.market))])],
    key = ids.join();
  return useMemo(() => {
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the coins are compared by their names in `key`, because the list is new at every draw
    const all = ids.map((id) => ({ id })),
      usd = rgb(l.usd, 0.68),
      grey = rgb(l.usd, 0.42),
      [r = 0, g = 0, b = 0] = l.css['--s']!.split(',').map((v) => (Number(v) / 255) ** 1.35 * 0.92),
      light: Layer['rgb'] = [r, g, b];
    return { usd, grey, light, of: (a) => (a === 'USDC' ? usd : a ? rgb(shadeOf(a, all, l), 0.6) : grey) };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the line above says which change counts
  }, [l, key]);
}

/** The canvas of the liquid. It lies over the glass of the vessels and under everything written on them. */
type Pour = (from: Where, to: Where, text: string) => void;
export function Picture({
  plan,
  pour,
  to,
  children,
}: {
  plan: Plan;
  /** Whose address stands in the form. */ to: string | null;
  /** Fills the form in, with an amount too. */ pour: Pour;
  children?: ReactNode;
}): JSX.Element {
  const ink = useRef<HTMLCanvasElement>(null),
    [basin, made] = useState<Basin | null>(null),
    plug = usePlug(),
    open = useOpen(),
    box = useRef<HTMLDivElement>(null),
    [pull, drag] = useState<{ from: Where; x: number; y: number; x0: number; y0: number; over: End | null; who: string | null } | null>(
      null,
    ),
    from = useRef<{ w: Where; x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    let b: Basin;
    try {
      b = new Basin(ink.current!);
    } catch {
      return;
    }
    made(b);
    return () => {
      b.close();
      made(null);
    };
  }, []);
  const places = useKnown(plug.money?.places) ?? [],
    people = useKnown(plug.money?.people) ?? [],
    ways = useKnown(plug.money?.ways) ?? [],
    [near, point] = useState<string | null>(null),
    of = (w: Where): Place | undefined => places.find((p) => p.where === w);
  const at = (e: React.PointerEvent): { x: number; y: number } => {
    const b = box.current!.getBoundingClientRect(),
      z = b.width / (box.current!.offsetWidth || 1);
    return { x: (e.clientX - b.x) / z, y: (e.clientY - b.y) / z };
  };
  const land = (e: React.PointerEvent): { over: End | null; who: string | null } => {
    const el = document
      .elementsFromPoint(e.clientX, e.clientY)
      .map((x) => x.closest<HTMLElement>('[data-end]'))
      .find(Boolean);
    return { over: (el?.dataset['end'] as End) ?? null, who: el?.dataset['who'] ?? null };
  };
  const can = (a: Where, z: End | null): boolean => !!z && z !== a && z !== 'outside' && ways.some((w) => w.from === a && w.to === z);
  const down = (e: React.PointerEvent): void => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-vessel]');
    if (el && e.button === 0) {
      const p = at(e);
      from.current = { w: el.dataset['vessel'] as Where, ...p };
    }
  };
  const move = (e: React.PointerEvent): void => {
    const f = from.current;
    if (!f) return;
    const p = at(e);
    if (!pull && Math.hypot(p.x - f.x, p.y - f.y) < 9) return;
    if (!pull) box.current!.setPointerCapture(e.pointerId);
    drag({ from: f.w, x0: f.x, y0: f.y, ...p, ...land(e) });
  };
  const up = (): void => {
    from.current = null;
    if (!pull) return;
    const { from: a, over: z, who } = pull;
    drag(null);
    if (!can(a, z)) return;
    if (z === 'somebody') {
      const p = people.find((x) => x.id === who);
      open('', p ? { k: 'send', to: p.address, name: p.name } : { k: 'people' });
    } else open('', { k: 'shift', from: a, to: z as Where });
  };
  const road =
      ways.find((w) => w.from === 'outside' && w.to === 'wallet' && w.address) ?? ways.find((w) => w.from === 'outside' && w.address),
    whose = (e: React.SyntheticEvent): void => point((e.target as HTMLElement).closest<HTMLElement>('[data-who]')?.dataset['who'] ?? null);
  const good = pull && can(pull.from, pull.over),
    lit = (w: End): string =>
      pull ? (pull.from === w ? ' taken' : pull.over === w && good ? ' aim' : can(pull.from, w) ? ' may' : ' cannot') : '';
  return (
    <BasinIs.Provider value={basin}>
      <div
        className={`flow${pull ? ' pulling' : ''}`}
        ref={box}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => {
          from.current = null;
          drag(null);
        }}
        onPointerOver={whose}
        onFocus={whose}
        onPointerLeave={() => point(null)}
        onClickCapture={(e) => {
          if (pull) e.stopPropagation();
        }}
      >
        <div className="f-left">
          {children}
          <Trading p={of('trading')} plan={plan} lit={lit('trading')} />
        </div>
        <div className="f-mid">
          <Wallet p={of('wallet')} plan={plan} lit={lit('wallet')} />
        </div>
        <div className="f-right">
          <Outside road={road} lit={lit('outside')} />
          <People lit={lit('somebody')} who={pull?.who ?? null} />
          <Spending p={of('spending')} plan={plan} lit={lit('spending')} pour={pour} />
        </div>
        <canvas ref={ink} aria-hidden />
        <Routes
          plan={plan}
          who={pull?.who ?? near ?? (plan.to === 'somebody' ? (people.find((p) => p.address === to)?.id ?? null) : null)}
          near={!!near}
          pull={pull ? { from: pull.from, to: good ? pull.over : null } : null}
          people={people}
        />
        {pull ? (
          <div className={`f-pull${good ? ' good' : ''}`}>
            <svg aria-hidden>
              <path d={`M${pull.x0} ${pull.y0}L${pull.x} ${pull.y}`} />
              <circle cx={pull.x0} cy={pull.y0} r={2.5} />
            </svg>
            <span style={{ transform: `translate(${pull.x}px,${pull.y}px)` }}>
              {good
                ? pull.over === 'somebody'
                  ? `Send to ${people.find((x) => x.id === pull.who)?.name ?? 'somebody'}`
                  : `Move to ${NAME[pull.over as Where].toLowerCase()}`
                : `From ${NAME[pull.from].toLowerCase()} to…`}
            </span>
          </div>
        ) : null}
      </div>
    </BasinIs.Provider>
  );
}

/** How many square px a dollar takes. One figure for all three, so that the vessels can be compared by eye. */
const ScaleIs = createContext<{ per: number; tell(w: Where, room: number): void }>({ per: 0, tell: () => {} });
export function Scale({ children }: { children: ReactNode }): JSX.Element {
  const plug = usePlug(),
    places = useKnown(plug.money?.places) ?? [],
    [rooms, set] = useState<Partial<Record<Where, number>>>({}),
    tell = useCallback((w: Where, room: number) => set((o) => (Math.abs((o[w] ?? 0) - room) < 60 ? o : { ...o, [w]: room })), []);
  const FULL: Record<Where, number> = { wallet: 0.84, trading: 0.6, spending: 0.62 },
    per = Math.min(
      ...places.filter((p) => Number(p.value) > 0 && rooms[p.where]).map((p) => (rooms[p.where]! * FULL[p.where]) / Number(p.value)),
    );
  return <ScaleIs.Provider value={{ per: Number.isFinite(per) ? per : 0, tell }}>{children}</ScaleIs.Provider>;
}
interface Part {
  id: string;
  v: number;
  rgb: Layer['rgb'];
  held?: boolean;
  ghost?: boolean;
}
/** A pane that holds liquid. It gives its lines the place where their layer ends. */
function Vessel({
  where,
  parts,
  plan,
  least,
  lit,
  hot,
  className = '',
  children,
}: {
  where: Where;
  parts: readonly Part[];
  plan: Plan;
  least: number;
  lit: string;
  hot: string | null;
  className?: string;
  children(at: ReadonlyMap<string, { y: number; h: number }>, w: number): ReactNode;
}): JSX.Element {
  const basin = useContext(BasinIs),
    { per, tell } = useContext(ScaleIs),
    plug = usePlug(),
    inks = useInks(),
    k = useLook().k,
    [box, { w, h }] = useSize<HTMLDivElement>(),
    inW = Math.max(1, w - 8),
    inH = Math.max(1, h - 8);
  useEffect(() => {
    if (w && h) tell(where, inW * inH);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only another size of the glass is told on
  }, [w, h]);
  const price = (asset: string): number =>
    asset === 'USDC'
      ? 1
      : (() => {
          const x = (plug.holdings.read() as { value?: readonly Holding[] }).value?.find((k) => k.asset === asset && k.price);
          return toPixel(x?.price ?? '0');
        })();
  const out = plan.from === where && plan.leaves ? Number(plan.leaves) * price(plan.asset) : 0,
    into = plan.to === where && plan.lands ? Number(plan.lands) * price(plan.asset) : 0;
  let all: Part[] = parts.map((x) => (x.id === plan.asset && out ? { ...x, v: Math.max(0, x.v - out) } : x));
  if (out) all = [...all, { id: 'leaves', v: out, rgb: inks.light, ghost: true }];
  if (into) all = [...all, { id: 'lands', v: into, rgb: inks.light, ghost: true }];
  const own = all.map((x) => Math.max(x.v > 0 ? 0.8 : 0, (x.v * per) / inW)),
    wide = spread(own, least),
    level = own.reduce((a, b) => a + b, 0),
    fan: [number, number] = least ? [inW * 0.04, Math.min(inW * (inW < 430 ? 0.2 : 0.33), inW > 1000 ? 380 : 230)] : [0, inW],
    y = new Map<string, { y: number; h: number }>();
  let up = 0;
  all.forEach((x, i) => {
    y.set(x.id, { y: 4 + up, h: wide[i]! });
    up += wide[i]!;
  });
  useLayoutEffect(() => {
    const el = box.current?.parentElement;
    if (!basin || !el || !per || !w) return;
    const body: Body = {
      layers: all.map((x, i): Layer => ({
        id: x.id,
        rgb: x.rgb,
        a: own[i]!,
        b: wide[i]!,
        ...(x.held ? { held: true } : {}),
        ...(x.ghost ? { ghost: true } : {}),
      })),
      fan,
      hot,
    };
    basin.pour(el, 10 * k, body);
  });
  useEffect(() => {
    const el = box.current?.parentElement;
    return () => {
      if (basin && el) basin.drop(el);
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the box and what holds it are the same as long as this part stands
  }, [basin]);
  // The figure floats on the liquid. Where a list stands above it, it lies in the liquid, so that it never covers a line.
  const float = where === 'wallet' || level < 46 ? Math.min(inH - 30, level + 10) : level - 32;
  return (
    <Pane className={`vessel ${where}${lit} ${className}`} edge={20} label={NAME[where]}>
      <div className="v-in" ref={box} data-vessel={where} data-end={where} style={{ '--fan': `${fan[1] - 4}px` } as CSSProperties}>
        {children(y, w)}
        {out && per ? (
          <em className="v-tag" style={{ bottom: float }}>
            −{cash(plan.asset === 'USDC' ? plan.leaves : out.toFixed(2))}
          </em>
        ) : null}
        {into && per ? (
          <em className="v-tag" style={{ bottom: float }}>
            +{cash(plan.asset === 'USDC' ? plan.lands : into.toFixed(2))}
          </em>
        ) : null}
      </div>
    </Pane>
  );
}
function Head({ where, p, more, big }: { where: Where; p: Place | undefined; more: ReactNode; big?: boolean }): JSX.Element {
  const open = useOpen(),
    places = usePlug().money?.places,
    read = useKnown(places) !== null,
    gap = useGap(places);
  return (
    <button type="button" className={`v-head${big ? ' grand' : ''}`} onClick={() => open('', { k: 'place', where })}>
      <Sign of={SIGN[where]} />
      <span>
        <b>{NAME[where]}</b>
        <small>{more}</small>
      </span>
      <strong>{!p ? (read ? '' : gap) : p.read === 'unknown' ? 'Not read' : cash(p.value)}</strong>
    </button>
  );
}

/** What a person owns by themselves: every coin and the dollars, each layer named where it ends. */
function Wallet({ p, plan, lit }: { p: Place | undefined; plan: Plan; lit: string }): JSX.Element {
  const plug = usePlug(),
    holdings = useKnown(plug.holdings) ?? [],
    [hot, warm] = useState<string | null>(null),
    mine = holdings.filter((h) => h.where === 'wallet' && !h.onItsWay && Number(h.value ?? 0) > 0);
  const inks = useInks(),
    parts = useMemo<Part[]>(() => {
      const by = new Map<string, number>();
      // oxlint-disable-next-line react-hooks/exhaustive-deps -- what lies in the wallet is a part of the holdings, and changes with them
      for (const h of mine) by.set(h.asset, (by.get(h.asset) ?? 0) + Number(h.value));
      return [...by]
        .map(([id, v]) => ({ id, v, rgb: inks.of(id) }))
        .sort((a, b) => (a.id === 'USDC' ? 1 : b.id === 'USDC' ? -1 : b.v - a.v));
      // oxlint-disable-next-line react-hooks/exhaustive-deps -- the line above says which change counts
    }, [holdings, inks]);
  return (
    <Vessel where="wallet" parts={parts} plan={plan} least={30} lit={lit} hot={hot}>
      {(at, w) => (
        <>
          <Head where="wallet" p={p} big more={p ? (p.keptBy === 'Only you' ? 'Only you have the key' : p.keptBy) : ''} />
          <div className="v-lines" onPointerLeave={() => warm(null)}>
            {parts.map((x) => {
              const y = at.get(x.id);
              return y && y.h > 9 ? (
                <Coin
                  key={x.id}
                  asset={x.id}
                  style={{ bottom: y.y, height: y.h }}
                  h={mine.filter((h) => h.asset === x.id)}
                  warm={warm}
                  wide={w > 900}
                  vast={w > 1300}
                />
              ) : null;
            })}
          </div>
          {!parts.length && p ? (
            <div className="v-none">
              <p>Nothing lies here yet. Only you hold the key to this place: coins you buy to own and dollars you add come here.</p>
              <Offers has={[]} />
            </div>
          ) : null}
        </>
      )}
    </Vessel>
  );
}
const marketOf = (plug: ReturnType<typeof usePlug>, asset: string): string | null => {
  const a = known(plug.daily?.asset(asset).read());
  return a?.own ?? a?.main ?? null;
};
function Coin({
  asset,
  h,
  style,
  warm,
  wide,
  vast,
}: {
  asset: string;
  h: readonly Holding[];
  style: CSSProperties;
  warm(id: string | null): void;
  /** There is room for its day: the way of the price, and what it did in dollars. */ wide: boolean;
  /** The way of its price runs along the whole layer. */ vast: boolean;
}): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    market = marketOf(plug, asset),
    usd = asset === 'USDC',
    paths = useKnown(wide && !usd ? plug.daily?.paths?.('1D') : undefined),
    sum = (f: (x: Holding) => Dec | null): Dec | null =>
      h.every((x) => f(x) !== null) ? h.map((x) => f(x)!).reduce((a, b) => add(a, b)) : null,
    ch = h[0]?.change24h ?? null;
  return (
    <button
      type="button"
      className={`v-coin${vast ? ' vast' : ''}`}
      style={style}
      onPointerEnter={() => warm(asset)}
      onFocus={() => warm(asset)}
      onBlur={() => warm(null)}
      onClick={() => open('', usd ? { k: 'shift', from: 'wallet', to: 'trading' } : { k: 'coin', id: asset })}
    >
      <Face of={asset} />
      <span className="name">
        {usd ? 'Dollars' : (h[0]?.name ?? asset)}
        <small>{usd ? '' : many(sum((x) => x.amount) ?? '0', 5)}</small>
      </span>
      {wide ? (
        <>
          {vast && !usd ? <span className="n each">{market ? <Price id={market} /> : ''}</span> : null}
          {usd ? null : <Way path={paths?.[idOf(plug, asset)] ?? paths?.[asset]} w={vast ? 900 : 120} h={22} />}
          <span className={`n made ${tone(sum((x) => x.day ?? null))}`}>
            {usd
              ? ''
              : cash(
                  sum((x) => x.day ?? null),
                  true,
                )}
          </span>
        </>
      ) : null}
      <span className="n">{cash(sum((x) => x.value))}</span>
      <span className={`n far ${usd ? '' : tone(ch, 4)}`}>{usd ? '' : pct(ch)}</span>
    </button>
  );
}
/** Dollars that can leave are liquid. What stands behind a trade or an order is held, in the colour of its coin. */
function Trading({ p, plan, lit }: { p: Place | undefined; plan: Plan; lit: string }): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    [hot, warm] = useState<string | null>(null),
    by = marketsBy(plug),
    account = useKnown(plug.account),
    trades = useKnown(plug.positions) ?? [];
  const inks = useInks(),
    parts: Part[] = [
      ...(p?.stuck ?? [])
        .flatMap((s) =>
          s.parts?.length
            ? s.parts.map((x) => ({ id: x.id, v: toPixel(x.amount), rgb: inks.of(x.market ? baseOf(plug, x.market) : ''), held: true }))
            : [{ id: s.why, v: toPixel(s.amount), rgb: inks.grey, held: true }],
        )
        .sort((a, b) => b.v - a.v),
      ...(Number(p?.mayLeave ?? 0) > 0 ? [{ id: 'USDC', v: Number(p!.mayLeave), rgb: inks.usd }] : []),
    ];
  return (
    <Vessel where="trading" parts={parts} plan={plan} least={0} lit={lit} hot={hot}>
      {() => (
        <>
          <Head
            where="trading"
            p={p}
            more={
              <>
                {p ? `Kept by ${p.keptBy}` : null}
                {account?.today && Number(account.today.change) ? (
                  <>
                    , <i className={tone(account.today.change)}>{cash(account.today.change, true)}</i> today
                  </>
                ) : null}
              </>
            }
          />
          <div className="v-list">
            <button
              type="button"
              className="v-group on"
              onPointerEnter={() => warm('USDC')}
              onPointerLeave={() => warm(null)}
              onClick={() => open('', { k: 'shift', from: 'trading', to: 'wallet' })}
            >
              <span className="name">Can leave now</span>
              <span className="n">{p ? cash(p.mayLeave) : ''}</span>
            </button>
            {p?.stuck.map((s) => (
              <div key={s.why}>
                <p className="v-group">
                  <span className="name">{s.words}</span>
                  {s.why === 'positions' ? <span className="n so">so far</span> : null}
                  <span className="n">{cash(s.amount)}</span>
                </p>
                {s.parts?.map((x) => {
                  const b = x.market ? baseOf(plug, x.market) : null,
                    t = s.why === 'positions' ? trades.find((q) => q.market === x.market) : undefined;
                  return (
                    <button
                      key={x.id}
                      type="button"
                      className="v-row"
                      onPointerEnter={() => warm(x.id)}
                      onPointerLeave={() => warm(null)}
                      onClick={() => open('', x.market ? coinOf(plug, x.market) : { k: 'place', where: 'trading' })}
                    >
                      {b ? <Face of={b} share={by.get(x.market!)?.group === 'stock'} /> : <Sign of="line" />}
                      <span className="name">{x.words}</span>
                      {t ? <span className={`n so ${tone(t.profit)}`}>{cash(t.profit, true)}</span> : null}
                      <span className="n">{cash(x.amount)}</span>
                    </button>
                  );
                })}
              </div>
            ))}
            {p && !p.stuck.length && !Number(p.value) ? <p className="v-none">Money here can trade at once.</p> : null}
          </div>
        </>
      )}
    </Vessel>
  );
}
function Spending({ p, plan, lit, pour }: { p: Place | undefined; plan: Plan; lit: string; pour: Pour }): JSX.Element {
  const plug = usePlug(),
    full = (useKnown(plug.money?.ways) ?? []).some((w) => w.from === 'wallet' && w.to === 'spending' && Number(w.most) > 0),
    moves = placesOf(plug).includes('spending');
  const inks = useInks(),
    parts: Part[] = p && Number(p.value) > 0 ? [{ id: 'USDC', v: Number(p.value), rgb: inks.usd }] : [];
  return (
    <Vessel where="spending" parts={parts} plan={plan} least={0} lit={lit} hot={null}>
      {() => (
        <>
          <Head where="spending" p={p} more={p?.keptBy ?? ''} />
          <div className="v-list">
            <p className="v-group on">
              <span className="name">Can leave now</span>
              <span className="n">{p ? cash(p.mayLeave) : ''}</span>
            </p>
            {p?.stuck.map((s) => (
              <p key={s.why} className="v-group">
                <span className="name">{s.words}</span>
                <span className="n">{cash(s.amount)}</span>
              </p>
            ))}
            {full ? (
              <>
                <p className="v-group">
                  <span className="name">Fill it up from your wallet</span>
                </p>
                <div className="v-fill">
                  {['100', '500', '1000'].map((x) => (
                    <button
                      key={x}
                      type="button"
                      aria-label={`Move $${x} from your wallet to spending`}
                      onClick={() => pour('wallet', 'spending', x)}
                    >
                      {cash(x).split('.')[0]}
                    </button>
                  ))}
                </div>
              </>
            ) : (
              <p className="v-none">{moves ? 'Money you pay with. It fills up from your wallet or from trading.' : SPENDING_STAYS}</p>
            )}
            {parts.length && moves ? (
              <button type="button" className="v-row" onClick={() => pour('spending', 'wallet', '')}>
                <Sign of="out" />
                <span className="name">Take some back</span>
              </button>
            ) : null}
          </div>
        </>
      )}
    </Vessel>
  );
}
function Outside({ road, lit }: { road: Road | undefined; lit: string }): JSX.Element {
  const why = useWhy('Your address', usePlug().money?.ways) ?? 'Your address can’t be shown here yet.';
  const open = useOpen();
  return (
    <Pane className={`outside${lit}`} label="From outside">
      <div className="o-in" data-end="outside" onClick={() => open('', { k: 'add' })}>
        <Sign of="in" />
        <span>
          <b>From outside</b>
          <small>{road?.address ? `${short(road.address)} on ${road.network ?? 'its network'}` : why}</small>
        </span>
        {road?.address ? <Copy text={road.address} /> : null}
      </div>
    </Pane>
  );
}
/** One press and the form knows who. */
function People({ lit, who }: { lit: string; who: string | null }): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    all = useKnown(plug.money?.people) ?? [];
  return (
    <Pane className={`people${lit}`} label="People">
      <div className="p-in" data-end="somebody">
        {all.slice(0, 6).map((p) => (
          <button
            key={p.id}
            type="button"
            className={`p-one${who === p.id ? ' aim' : ''}`}
            data-end="somebody"
            data-who={p.id}
            onClick={() => open('', { k: 'send', to: p.address, name: p.name })}
          >
            <Dot name={p.name ?? p.address} />
            <span>
              <b>{p.name ?? short(p.address)}</b>
              <small>
                {p.times === 1 ? 'sent once' : `sent ${p.times} times`}
                {p.lastSent ? `, ${day(p.lastSent)}` : ''}
              </small>
            </span>
            <em>Send</em>
          </button>
        ))}
        <button type="button" className="p-one" onClick={() => open('', { k: 'people' })}>
          <i className="m-dot new">
            <svg viewBox="0 0 16 16" aria-hidden>
              <path d="M8 3.500v9M3.500 8h9" />
            </svg>
          </i>
          <span>
            <b>Somebody new</b>
            <small>To any address</small>
          </span>
        </button>
      </div>
    </Pane>
  );
}
