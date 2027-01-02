/** What you pick rises out of Home as one large sheet of glass: the thing itself on the left, what you do with it on the right. On a very wide screen it lies beside Home instead, always open. */
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type JSX } from 'react';
import { usePart } from '../../base/use-live.ts';
import { leadsAtOnce } from '../../base/press.ts';
import { useShutBeside } from '../../base/shut.ts';
import type { Live, Dec, MarketId, Plug } from '../../plug.ts';
import { WAY, useSpan, type Span } from '../columns/chart.tsx';
import { contractOf } from '../columns/contract.ts';
import { spans, useMarks } from '../columns/coin.tsx';
import { Guard } from '../columns/guard.tsx';
import { ColIs, Face, HouseIs, Moved, MovedIn, Price, Sign, useKnown, useMarket, useOpen, usePlug, type Col } from '../columns/kit.tsx';
import { useAsset } from '../columns/pieces.tsx';
import { pct, priced, tone } from '../columns/figure.ts';
import { goBack, nowhere, openedFrom } from '../columns/later.tsx';
import { PageOf, titleOf } from '../columns/pages.tsx';
import { Why } from '../columns/state.tsx';
import { useOfDays } from '../columns/state-move.tsx';
import { takenIn, useTakenIn } from '../columns/taken.ts';
import { idOf, keyOf, known, largest, paysOf, whereOf, type Page } from '../columns/trail.ts';
import { comparedIn } from './way-back.ts';
import { Candles, FITS, LENGTHS, type Length } from './candles.tsx';
import { Lens } from './parts.tsx';
import { Pane, useLens } from './pool.tsx';
import { SmallOf } from './small.tsx';
import { DealMain, DealSide } from './stage-deal.tsx';
import { AlertForm, ExitForm, MarginForm, OrderForm, TradeForm } from './stage-forms.tsx';
import { GlassSwap, GlassWalletOrder, GlassWalletPlace } from '../from-wallet/glass.tsx';
import { LinesAt, type Line, type Shown } from './stage-lines.ts';
import { AwayIs, ClosedList, Buy, Everything, LineIs, NextIs, PlaceIs, ToldIs } from './stage-lists.tsx';
import { MoneyIn, TO_PAYMENT, isMoney, moneyFrom } from './stage-money.tsx';
import { Own } from './stage-own.tsx';
import { brief, useStageKeys, type RoomProps } from './stage-keys.ts';
import { ShareTrade, TakenForm } from './stage-taken.tsx';
import { LeaveIs, LostIs, Receipt, Review, ReviewSale, SoldSlip } from './stage-sure.tsx';
import { useOn } from '../columns/kept.ts';
import './stage.css';
export { brief, useStageKeys, type RoomProps };

/** The coin a page is about, so that its picture stays beside whatever is done with it. */
export function coinIn(plug: Plug, p: Page | undefined): string | null {
  const of = (m: MarketId | null | undefined): string | null => (m ? idOf(plug, m) : null);
  if (!p) return null;
  switch (p.k) {
    case 'coin':
    case 'exit':
    case 'margin':
    case 'trade':
    case 'swap':
    case 'alert':
      return p.id;
    case 'order':
      return of(known(plug.orders.read())?.find((o) => o.id === p.id)?.market);
    case 'fromwallet': {
      const coin = known(plug.fromWallet?.items.read())?.find((x) => x.id === p.id || x.was === p.id)?.coin;
      return coin ? (known(plug.daily?.asset(coin).read())?.id ?? null) : null;
    }
    case 'lost':
    case 'share':
    case 'deal':
      return of(p.market);
    case 'taken':
      return of(takenIn(plug));
    case 'sure':
    case 'done':
      return 'market' in p.draft ? of(p.draft.market) : null;
    case 'suresell':
      return known(plug.daily?.asset(p.ask.asset).read())?.id ?? null;
    case 'sold':
      return known(plug.daily?.asset(p.asset).read())?.id ?? null;
    default:
      return null;
  }
}
const NO_ITEMS: Live<readonly unknown[]> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
const LONE: Col = { lane: 'stage', at: 0, pick: null, span: 1, rows: 26, next: null, from: null };
type Props = RoomProps;
/** The coin whose picture stands at the left: the last one on the way here. Beside Home there always is one, so that the chart never makes way for a list. */
function useCoin(trail: readonly Page[], always: boolean): string | null {
  const plug = usePlug(),
    was = useRef<{ key: string; id: string | null }>({ key: '', id: null }),
    key = trail.map(keyOf).join();
  usePart(plug.daily!.assets, (a) => a.length);
  usePart(plug.orders, (o) => o.length);
  usePart(plug.fromWallet?.items ?? NO_ITEMS, (o) => o.length);
  useTakenIn();
  let id: string | null = null;
  for (let i = trail.length - 1; i >= 0 && !id; i--) id = coinIn(plug, trail[i]);
  // An order that is filled while its page is open is gone from the list; its coin stays.
  if (id || was.current.key !== key) was.current = { key, id: id ?? (always ? (was.current.id ?? largest(plug)) : null) };
  return was.current.id;
}

/** The pages where something is held. */
const HELD: ReadonlySet<string> = new Set(['leave', 'sure', 'suresell', 'suremoney', 'surepay']);
/** A panel that opens with a review comes without its rise: what is held stands where it stays. */
const useStill = (trail: readonly Page[]): string => useState(() => (HELD.has(trail.at(-1)!.k) ? ' still' : ''))[0];
export function Stage(p: Props): JSX.Element {
  const plug = usePlug(),
    lens = useLens<HTMLDivElement>(12, 26, 60),
    last = p.trail.at(-1)!,
    still = useStill(p.trail),
    id = useCoin(p.trail, false),
    // Read while it is drawn: a field in it takes the focus before anything here runs.
    [from] = useState(openedFrom);
  useShutBeside(lens.ref);
  useOn([], () => {
    if (!lens.ref.current?.contains(document.activeElement)) lens.ref.current?.focus({ preventScroll: true });
    return () => goBack(from);
  });
  // The button that led on to the next page went with its own.
  useOn([keyOf(last)], () => {
    if (nowhere()) lens.ref.current?.focus({ preventScroll: true });
  });
  return (
    <>
      <div className="veil" onClick={p.shut} />
      <div
        className={`stage sheet${id ? ' two' : ''}${still}`}
        ref={lens.ref}
        style={lens.style}
        role="dialog"
        aria-label={titleOf(plug, last)}
        tabIndex={-1}
      >
        {lens.filter}
        <button type="button" className="x" aria-label="Close" onClick={p.shut}>
          <Sign of="shut" />
        </button>
        <Inside {...p} id={id} />
      </div>
    </>
  );
}
/** The same, beside Home. Before anything is picked it shows what holds most of the person's money. */
export function Dock({ wait, ...p }: Props & { wait?: boolean }): JSX.Element {
  const id = useCoin(p.trail, true),
    still = useStill(p.trail);
  return (
    <Pane className={`stage dock${id ? ' two' : ''}${still}`} edge={20}>
      {wait ? (
        <span className="market-wait" role="status">
          Opening chart…
        </span>
      ) : (
        <Inside {...p} id={id} />
      )}
    </Pane>
  );
}

function Inside({ trail, back, id }: Props & { id: string | null }): JSX.Element {
  const plug = usePlug(),
    house = useContext(HouseIs),
    box = useRef<HTMLDivElement>(null),
    last = trail.at(-1)!,
    key = keyOf(last),
    compared = comparedIn(trail) !== null,
    side = id && last.k === 'coin' ? null : last,
    [shown, show] = useState<Shown | null>(null),
    here = useCallback((s: Shown | null) => show(s), []);
  useEffect(() => {
    const field = [...(box.current?.querySelectorAll<HTMLElement>('input[data-main],.m-code input') ?? [])].find(
      (e) => !e.closest('[hidden]'),
    );
    field?.focus({ preventScroll: true });
    // Chosen from a comparison by the keyboard: the next Tab begins beside the coin, at what can be done with it.
    if (compared && nowhere()) box.current?.focus({ preventScroll: true });
  }, [key, compared]);
  const pays = paysOf(last),
    up = pays
      ? { word: TO_PAYMENT, go: () => house.open('stage', moneyFrom(trail) - 1, '', pays) }
      : trail.length > 1
        ? { word: titleOf(plug, trail.at(-2)!), go: () => back(trail.length - 2) }
        : id && side
          ? { word: titleOf(plug, { k: 'coin', id }), go: () => house.open('home', 0, '', { k: 'coin', id }) }
          : null;
  return (
    <>
      {id ? (
        <Guard>{last.k === 'deal' ? <DealAt page={last} at={trail.length - 1} /> : <CoinIs id={id} shown={shown} free={!side} />}</Guard>
      ) : null}
      <div className={`side${side ? '' : ' at-rest'}`} ref={box} tabIndex={-1}>
        {up ? (
          <button type="button" className="back-to" {...leadsAtOnce(up.go)}>
            <Sign of="go" />
            {up.word}
          </button>
        ) : null}
        <LinesAt.Provider value={here}>
          {!side ? (
            <Guard key={id}>
              <ColIs.Provider value={{ ...LONE, at: trail.length - 1 }}>
                <div className="s-page">
                  <Own id={id!} />
                </div>
              </ColIs.Provider>
            </Guard>
          ) : isMoney(side) ? (
            <Guard key="money">
              <div className="s-page">
                <MoneyIn trail={trail} />
              </div>
            </Guard>
          ) : (
            <At key={key} page={side} at={trail.length - 1} />
          )}
        </LinesAt.Provider>
      </div>
    </>
  );
}
/** A page of the glass where it has one of its own, and otherwise the one that works already. */
function own(p: Page): JSX.Element | null {
  switch (p.k) {
    case 'trade':
      return <TradeForm {...p} />;
    case 'swap':
      return <GlassSwap {...p} />;
    case 'exit':
      return <ExitForm {...p} />;
    case 'taken':
      return <TakenForm />;
    case 'share':
      return <ShareTrade market={p.market} />;
    case 'margin':
      return <MarginForm {...p} />;
    case 'alert':
      return <AlertForm {...p} />;
    case 'order':
      return <OrderForm id={p.id} />;
    case 'fromwallet':
      return p.id ? <GlassWalletOrder id={p.id} /> : <GlassWalletPlace />;
    case 'leave':
      return <LeaveIs />;
    case 'sure':
      return <Review draft={p.draft} said={p.said} />;
    case 'suresell':
      return <ReviewSale ask={p.ask} />;
    case 'done':
      return <Receipt {...p} />;
    case 'sold':
      return <SoldSlip {...p} />;
    case 'worth':
      return <Everything />;
    case 'place':
      return <PlaceIs where={p.where} />;
    case 'next':
      return <NextIs />;
    case 'closed':
      return <ClosedList selection={p.selection} />;
    case 'away':
      return <AwayIs />;
    case 'line':
      return <LineIs id={p.id} />;
    case 'told':
      return <ToldIs {...p} />;
    case 'lost':
      return <LostIs {...p} />;
    case 'deal':
      return <DealSide {...p} />;
    case 'markets':
      return <Buy />;
    default:
      return null;
  }
}
/** Its picture reads the same trade as the column beside it, and the address follows once. */
function DealAt({ page, at }: { page: Extract<Page, { k: 'deal' }>; at: number }): JSX.Element {
  const col = useMemo<Col>(() => ({ ...LONE, at }), [at]);
  return (
    <ColIs.Provider value={col}>
      <DealMain {...page} />
    </ColIs.Provider>
  );
}
function At({ page, at }: { page: Page; at: number }): JSX.Element {
  const col = useMemo<Col>(() => ({ ...LONE, at }), [at]),
    made = own(page);
  return (
    <ColIs.Provider value={col}>
      <Guard>
        {made ? (
          <div className="s-page">{made}</div>
        ) : (
          <div className={`columns page-${page.k}`}>
            <PageOf page={page} />
          </div>
        )}
      </Guard>
    </ColIs.Provider>
  );
}

/** Each range in its whole word and in two letters: beside a narrow chart the switch grows shorter before anything else goes. */
const BRIEF: Partial<Record<Span, string>> = { '1D': '1D', '1W': '1W', '1M': '1M', '1Y': '1Y' };
const BOTH = spans.map(
  ([k, w]) =>
    [
      k,
      <span key={k} className="both">
        <span>{w}</span>
        <abbr title={w}>{BRIEF[k] ?? w}</abbr>
      </span>,
    ] as const,
);
export function CoinIs({
  id,
  shown,
  free,
  readOnly = false,
}: {
  readOnly?: boolean;
  id: string;
  shown: Shown | null;
  /** No form is open: the ends of his own trade can be taken in the hand. */ free: boolean;
}): JSX.Element {
  const plug = usePlug(),
    house = useContext(HouseIs),
    a = useAsset(id),
    mine = known(usePart(plug.positions, (p) => p.find((x) => a?.markets.includes(x.market))?.market ?? ''));
  // One price on the whole sheet: that of the market the open form buys in, or his own trade is in, and otherwise of the busiest.
  const trades = mine || (a?.main ?? ''),
    market = shown?.market ?? trades,
    m = useMarket(market),
    marks = useMarks(a),
    [span, turn] = useSpan('1W'),
    [length, cut] = useState<Length | null>(null),
    f = useKnown(plug.daily?.board)?.rows[id],
    ofDays = useOfDays(),
    facts = useKnown(plug.daily?.facts?.(id)),
    paths = useKnown(plug.daily?.paths?.('1D')),
    open = useOpen(),
    q = plug.quote(trades),
    lo = known(usePart(q, (x) => x.low24h)),
    hi = known(usePart(q, (x) => x.high24h));
  const set = (s: Span): void => {
      turn(s);
      if (length && !FITS[length].includes(s)) cut(null);
    },
    long = (l: Length): void => {
      const far = (s: Span): number => Math.abs(spans.findIndex(([x]) => x === s) - spans.findIndex(([x]) => x === span)),
        to = [...FITS[l]].sort((x, y) => far(x) - far(y))[0]!;
      turn(to);
      cut(WAY[to][0] === l ? null : l);
    };
  const [pulled, pull] = useState<{ kind: 'stop' | 'target'; of: MarketId; price: Dec } | null>(null);
  useEffect(() => pull(null), [marks, id, free]);
  const lines = useMemo<readonly Line[]>(
    () =>
      shown?.lines ??
      marks.map((x, i): Line => {
        const line: Line = {
          id: `${x.kind}:${i}`,
          price: x.price,
          word: x.word,
          kind: x.kind,
          ...(free && mine && x.kind === 'entry' && plug.deal
            ? { open: () => house.open('stage', 0, '', { k: 'deal', market: mine, id: null }) }
            : {}),
        };
        if (!free || !x.of || (x.kind !== 'stop' && x.kind !== 'target')) return line;
        const { kind, of } = x;
        return {
          ...line,
          ...(pulled?.kind === kind && pulled.of === of ? { price: pulled.price, bright: true } : {}),
          drag: (price) => pull({ kind, of, price }),
          drop: (price) => house.open('stage', 0, '', { k: 'exit', id, market: of, what: kind, at: price }),
        };
      }),
    [shown, marks, free, mine, pulled, id, house, plug],
  );
  if (!a)
    return (
      <div className="main coin-main">
        <header className="c-head">
          <Face of={id} />
          <div className="c-name">
            <h1>{id}</h1>
          </div>
        </header>
        <Why what="This market" of={[plug.daily?.asset(id)]} none="This market isn’t traded here." />
      </div>
    );
  const where = whereOf(plug, a);
  const cells: [string, string, string?][] = [
    ...(lo && hi ? ([['24 hours', `${priced(m, lo)} – ${priced(m, hi)}`]] as [string, string][]) : []),
    ['Week', ofDays(pct(f?.week, 1)), tone(f?.week)],
    ['Month', ofDays(pct(f?.month, 1)), tone(f?.month)],
    ['3 months', ofDays(pct(f?.quarter, 1)), tone(f?.quarter)],
    ['24h volume', f?.volume ? `$${brief(f.volume)}` : '–'],
    ['Median daily move', ofDays(f?.usual ? `±${pct(f.usual, 1, false)}` : '–')],
    ['From high', ofDays(f?.top ? pct(`-${f.top.below.replace('-', '')}`, 0) : '–')],
  ];
  return (
    <div className="main coin-main">
      <header className="c-head">
        <Face of={a.symbol} share={a.group === 'stock'} />
        <div className="c-name">
          <h1>{a.name ?? a.symbol}</h1>
          <p>
            <b>{a.symbol}</b>
            {contractOf(a, m?.kind, where ? `on ${where}` : '')}
          </p>
        </div>
        <div className="c-price">
          <strong>
            <Price live id={market} />
          </strong>
          <p>
            <MovedIn live id={market} />
          </p>
        </div>
        <div className="c-len">
          <small>One candle</small>
          <Lens<Length> of={LENGTHS} on={length ?? (WAY[span][0] as Length)} set={long} label="How long one candle is" />
        </div>
        <Lens<Span> of={BOTH} on={span} set={set} label="How far back" />
        {readOnly ? null : (
          <button type="button" className="c-desk" title="Open on the desk" onClick={() => house.desk(mine || a?.future || trades)}>
            <Sign of="go" />
            <span>Open on the desk</span>
          </button>
        )}
      </header>
      <div className="c-chart">
        <Candles market={trades} now={market} m={m} span={span} length={length} lines={lines} bands={shown?.bands} press={shown?.press} />
      </div>
      <dl className="c-facts">
        {cells.map(([w, v, t]) => (
          <div key={w} data-open={w === '24h volume' || undefined}>
            <dt>{w}</dt>
            <dd className={t}>{v}</dd>
          </div>
        ))}
      </dl>
      {!readOnly && facts?.alike.length ? (
        <div className="c-alike">
          <span>Moves like it</span>
          {facts.alike.slice(0, 6).map((x) => (
            <button key={x.asset.id} type="button" {...leadsAtOnce(() => open('', { k: 'coin', id: x.asset.id }))}>
              <Face of={x.asset.symbol} share={x.asset.group === 'stock'} />
              <b>{x.asset.name ?? x.asset.symbol}</b>
              <SmallOf id={x.asset.main} path={paths?.[x.asset.id]} />
              <Moved id={x.asset.main} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
