import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Icon } from '@intafaced/ui/app';
import { navigate } from '../../app/location';
import { add, dec, ratio, str, times, SCALE, type Scaled } from '../../data/decimal';
import { num } from '../../data/figures';
import { actionById, actionsFor, keyOf, perpDraft, type Action, type FormSpec, type PerpSpec, type Thing } from '../box/actions';
import { planOf } from '../box/plan';
import { doAction, openBox, openForm, getUi } from '../box/ui';
import { coinName, getWorld, n, useWorld } from '../box/store';
import { Chart, type ChartLine } from './Chart';
import { Frame } from './Frame';
import { bookOf, fundingOf, liveOf, lotsText, nextFundingMs, useLive } from './live';
import { account, coinAmt, livePositions, markOf, pct, price, priceAt, tone, toNum, usd, usdSigned, type LivePosition } from './money';
import { CoinMark, Live, More, Panel, Seg, Tabs } from './parts';

/* ------------------------------------------------------------------ layouts */

export const PRESETS = [
  ['trade', 'Trade'],
  ['chart', 'Chart focus'],
  ['two', 'Two charts'],
  ['scanner', 'Scanner'],
  ['pnl', 'P&L'],
  ['options', 'Options'],
] as const;
type Preset = (typeof PRESETS)[number][0];
const PRESET_KEY = 'evo.desk.preset';
const readPreset = (): Preset => {
  const v = sessionStorage.getItem(PRESET_KEY);
  return PRESETS.some(([id]) => id === v) ? (v as Preset) : 'trade';
};

/** The fifteen panel types of today's desk, and where each lives in this build. */
const GALLERY: readonly [string, string, Preset | 'classic'][] = [
  ['Chart', 'Candles with your entry, liquidation and order lines', 'trade'],
  ['Order ticket', 'Long or short, docked, with the risk before review', 'trade'],
  ['Positions and orders', 'Positions, open orders, history, funding, calculator', 'trade'],
  ['Book', 'Both sides, the spread and the mark', 'trade'],
  ['Trades', 'The tape, beside the book', 'trade'],
  ['Account', 'Equity, available, margin used, margin ratio', 'trade'],
  ['Markets', 'A watchlist that follows your link colour', 'scanner'],
  ['Scanner', 'Every market, sorted by what moves', 'scanner'],
  ['Account P&L', 'Your equity over time and today’s result', 'pnl'],
  ['Closed trades', 'The journal of what you closed', 'pnl'],
  ['Chart 2', 'A second chart in its own link colour', 'two'],
  ['Depth ladder', 'Click a price to prefill a review', 'classic'],
  ['Asset', 'About the coin and its venue', 'classic'],
  ['Options chain', 'Read-only chain and payoff', 'classic'],
  ['Social', 'Who’s trading this market', 'classic'],
];

/* ------------------------------------------------------------------ drafts */

type Draft = {
  side: 'long' | 'short';
  type: 'market' | 'limit' | 'stop-market' | 'stop-limit' | 'trailing';
  size: string;
  unit: 'coin' | 'usdc';
  price: string;
  reduce: boolean;
  post: boolean;
  tif: 'GTC' | 'IOC';
  tpsl: boolean;
  tp: string;
  sl: string;
};
const EMPTY: Draft = {
  side: 'long',
  type: 'market',
  size: '',
  unit: 'coin',
  price: '',
  reduce: false,
  post: false,
  tif: 'GTC',
  tpsl: false,
  tp: '',
  sl: '',
};
/** A draft keeps for five minutes as a draft and then empties (M4); it never re-arms a review. */
const KEEP_MS = 5 * 60_000;
let kept: { coin: string; draft: Draft; at: number } | null = null;

/* ------------------------------------------------------------------ the desk */

export function Desk({ path, search }: { path: string; search: string }) {
  useWorld();
  useLive();
  const asked = (new URLSearchParams(search).get('symbol') ?? 'BTC-PERP').split('-')[0]!.toUpperCase();
  const [preset, setPresetState] = useState<Preset>(readPreset);
  const setPreset = (p: Preset) => {
    sessionStorage.setItem(PRESET_KEY, p);
    setPresetState(p);
  };
  const [ticketCoin, setTicketCoin] = useState(() => (kept && Date.now() - kept.at < KEEP_MS ? kept.coin : asked));
  const [draft, setDraftState] = useState<Draft>(() =>
    kept && Date.now() - kept.at < KEEP_MS && kept.coin === ticketCoin ? kept.draft : EMPTY,
  );
  const setDraft = (d: Draft) => {
    kept = { coin: ticketCoin, draft: d, at: Date.now() };
    setDraftState(d);
  };
  const drafting = draft.size.trim() !== '' || draft.price.trim() !== '';
  const [peek, setPeek] = useState<string | null>(null);
  const [gallery, setGallery] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const sizeRef = useRef<HTMLInputElement>(null);

  // Peek while an order is being edited, replace while browsing (decided, concept-2).
  useLayoutEffect(() => {
    if (asked === ticketCoin) return setPeek(null);
    if (!getWorld().coins.some((c) => c.coin === asked && c.perp)) return;
    if (drafting) setPeek(asked);
    else {
      setPeek(null);
      setTicketCoin(asked);
      setDraftState(EMPTY);
      kept = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked]);

  const chartCoin = peek ?? ticketCoin;
  const endPeek = () => navigate(`/trade/futures?symbol=${ticketCoin}-PERP`, true);

  // Desk keys: only on the bare desk, never while typing, never with the box, a menu or a dialog open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ui = getUi();
      if (ui.open || ui.page || e.defaultPrevented) return;
      // The box keeps its element mounted while shut, so only a layer that is actually on screen blocks desk keys.
      if (
        [...document.querySelectorAll<HTMLElement>('dialog[open], [aria-modal="true"], .evo-look')].some((x) =>
          x.checkVisibility({ visibilityProperty: true }),
        )
      )
        return;
      const el = e.target as HTMLElement;
      const typing = el.closest?.('input, textarea, select, [contenteditable="true"]');
      if (e.key === 'Escape') {
        // A peek is the top layer on the desk, above a focused ticket field: Escape ends it and leaves the draft as it is.
        if (gallery) return setGallery(false);
        if (peek) return endPeek();
        if (typing) {
          (typing as HTMLElement).blur();
          return;
        }
        if (selected) return setSelected(null);
        return;
      }
      if (typing || e.metaKey || e.ctrlKey) return;
      if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        const i = PRESETS.findIndex(([id]) => id === preset);
        setPreset(PRESETS[(i + (e.key === 'ArrowLeft' ? PRESETS.length - 1 : 1)) % PRESETS.length]![0]);
        return;
      }
      if (e.altKey || e.repeat) return;
      if (e.key.toLowerCase() === 'q' && e.shiftKey) {
        e.preventDefault();
        sizeRef.current?.focus();
        return;
      }
      // The foundation keeps its page keys off on /trade/*, so the desk looks each key up in ACTIONS itself.
      const action = deskKey(e.key, selected ? { kind: 'position', symbol: selected } : { kind: 'coin', coin: ticketCoin });
      if (!action) return;
      e.preventDefault();
      if ((action.a.id === 'long' || action.a.id === 'short') && draft.size.trim()) {
        const side = action.a.id;
        setDraft({ ...draft, side });
        review({ ...draft, side });
        return;
      }
      if (action.a.id === 'flatten') return flatten(selected);
      doAction(action.a.id, action.t);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const review = (d: Draft) => {
    const spec = specOf(d, ticketCoin);
    if (!spec) return sizeRef.current?.focus();
    openForm(spec, true);
  };

  const positions = livePositions();
  const coinPos = (coin: string) => positions.find((p) => p.coin === coin);
  const lines = (coin: string): ChartLine[] => {
    const p = coinPos(coin);
    const out: ChartLine[] = [];
    if (p) {
      out.push({
        price: toNum(n(p.entryPrice)),
        label: `Entry ${p.side === 'long' ? 'long' : 'short'} ${num.coin(p.size)}`,
        kind: 'entry',
      });
      if (p.liq) out.push({ price: toNum(p.liq), label: 'Liq. est.', kind: 'liq' });
      const guard = getWorld().protections[p.symbol];
      if (guard?.takeProfit) out.push({ price: Number(guard.takeProfit), label: 'TP', kind: 'tp' });
      if (guard?.stopLoss) out.push({ price: Number(guard.stopLoss), label: 'SL', kind: 'sl' });
    }
    for (const o of getWorld()
      .orders.filter((x) => x.coin === coin)
      .slice(0, 4))
      out.push({ price: Number(o.price), label: `${o.side === 'buy' ? 'Buy' : 'Sell'} ${num.coin(o.amount)}`, kind: 'order' });
    return out;
  };

  const chart = (coin: string, area: string, link: 'a' | 'b' | 'off', peeking = false) => (
    <ChartPanel
      key={area}
      coin={coin}
      area={area}
      link={link}
      lines={lines(coin)}
      peeking={peeking}
      ticketCoin={ticketCoin}
      endPeek={endPeek}
    />
  );

  const body: Record<Preset, ReactNode> = {
    trade: (
      <>
        <Strip coin={chartCoin} peeking={Boolean(peek)} />
        {chart(chartCoin, 'chart', peek ? 'off' : 'a', Boolean(peek))}
        <BookPanel coin={ticketCoin} area="book" />
        {side()}
        <PositionsPanel area="pos" selected={selected} select={setSelected} flatten={() => flatten(selected)} />
      </>
    ),
    chart: (
      <>
        <Strip coin={chartCoin} peeking={Boolean(peek)} />
        {chart(chartCoin, 'chart', peek ? 'off' : 'a', Boolean(peek))}
        {side(true)}
        <PositionsPanel area="pos" selected={selected} select={setSelected} flatten={() => flatten(selected)} />
      </>
    ),
    two: (
      <>
        <Strip coin={chartCoin} peeking={Boolean(peek)} />
        {chart(chartCoin, 'chart', peek ? 'off' : 'a', Boolean(peek))}
        {chart(ticketCoin === 'ETH' ? 'BTC' : 'ETH', 'chart2', 'b')}
        {side()}
        <PositionsPanel area="pos" selected={selected} select={setSelected} flatten={() => flatten(selected)} />
      </>
    ),
    scanner: (
      <>
        <Strip coin={chartCoin} peeking={Boolean(peek)} />
        <Watchlist area="watch" current={chartCoin} />
        {chart(chartCoin, 'chart', peek ? 'off' : 'a', Boolean(peek))}
        {side()}
        <PositionsPanel area="pos" selected={selected} select={setSelected} flatten={() => flatten(selected)} />
      </>
    ),
    pnl: (
      <>
        <Strip coin={chartCoin} peeking={Boolean(peek)} />
        <PnlPanel area="chart" />
        <ClosedPanel area="book" />
        {side()}
        <PositionsPanel area="pos" selected={selected} select={setSelected} flatten={() => flatten(selected)} />
      </>
    ),
    options: (
      <>
        <Strip coin={chartCoin} peeking={Boolean(peek)} />
        <Panel area="chart" name="Options chain" tabs={<span className="evo-panel__title">Options chain</span>}>
          <div className="evo-blocker">
            <strong>Options are read-only and live on the classic desk in this trial.</strong>
            <span>The chain, the payoff and the option ticket are unchanged there. This direction rebuilds the futures desk first.</span>
            <button type="button" className="evo-btn" onClick={() => navigate(`/trade/futures?classic=1&symbol=${ticketCoin}-PERP`)}>
              Open the classic desk
            </button>
          </div>
        </Panel>
        <BookPanel coin={ticketCoin} area="book" />
        {side()}
        <PositionsPanel area="pos" selected={selected} select={setSelected} flatten={() => flatten(selected)} />
      </>
    ),
  };

  function side(withBook = false) {
    return (
      <div className="evo-side" style={{ gridArea: 'form' }}>
        <Ticket coin={ticketCoin} draft={draft} setDraft={setDraft} review={review} sizeRef={sizeRef} peek={peek} />
        {withBook ? <BookPanel coin={ticketCoin} area="" compact /> : <AccountPanel />}
        {withBook ? null : <Watchlist area="" current={ticketCoin} className="evo-side__watch" />}
      </div>
    );
  }

  const bar = (
    <div className="evo-layouts" role="tablist" aria-label="Desk layouts">
      {PRESETS.map(([id, name]) => (
        <button key={id} type="button" role="tab" aria-selected={preset === id} onClick={() => setPreset(id)}>
          {name}
        </button>
      ))}
      <button type="button" className="evo-layouts__add" aria-expanded={gallery} onClick={() => setGallery((g) => !g)}>
        <Icon name="plus" /> Panels
      </button>
      {gallery ? (
        <Gallery
          close={() => setGallery(false)}
          go={(p) => (p === 'classic' ? navigate(`/trade/futures?classic=1&symbol=${ticketCoin}-PERP`) : setPreset(p))}
        />
      ) : null}
    </div>
  );

  return (
    <Frame
      path={path}
      bar={bar}
      keys={
        <>
          <span title="L, T and F are the trial's default keys, not a final choice">
            <kbd>{keyName('long')}</kbd>
            <kbd>{keyName('short')}</kbd> Long, short · <kbd>{keyName('flatten')}</kbd> Close all · trial keys
          </span>
          <span>
            <kbd>⌥←</kbd>
            <kbd>⌥→</kbd> Layouts
          </span>
        </>
      }
    >
      <div className="evo-desk" data-preset={preset}>
        {body[preset]}
      </div>
    </Frame>
  );
}

const FUTURES: Thing = { kind: 'balance', account: 'futures' };

function flatten(_selected: string | null) {
  const spec = entryForm('flatten', FUTURES);
  if (spec) openForm(spec, true);
}

const keyName = (id: string) => {
  const a = actionById(id);
  return (a && keyOf(a)) ?? '';
};

function deskKey(key: string, t: Thing): { a: Action; t: Thing } | null {
  const k = key.toUpperCase();
  for (const thing of [t, FUTURES]) {
    const a = actionsFor(thing).find((x) => keyOf(x) === k && (thing === t || x.id === 'flatten'));
    if (a) return { a, t: thing };
  }
  return null;
}

function entryForm(id: string, t: Thing): FormSpec | null {
  const a = actionById(id);
  return a?.movesMoney && a.when(t) ? a.form(t) : null;
}

/* ------------------------------------------------------------------ strip (V8) */

function Countdown() {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const ms = nextFundingMs(now);
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return <>{`${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`}</>;
}

function Strip({ coin, peeking }: { coin: string; peeking: boolean }) {
  const c = getWorld().coins.find((x) => x.coin === coin);
  const mark = markOf(coin);
  const change = n(c?.change);
  const f = fundingOf(coin);
  return (
    <div className="evo-strip" data-bar="header" style={{ gridArea: 'strip' }} data-peek={peeking ? '' : undefined}>
      <button type="button" className="evo-strip__pick" onClick={() => openBox()} aria-label={`${coin} perpetual. Change market`}>
        <CoinMark coin={coin} />
        <strong>{coin}-PERP</strong>
        <Icon name="chevdown" />
      </button>
      <div className="evo-strip__mark">
        <Live value={priceAt(coin, mark)} className={`evo-num evo-num--l`} />
      </div>
      <dl className="evo-strip__facts">
        <div>
          <dt>Mark</dt>
          <dd className="evo-num">{priceAt(coin, mark)}</dd>
        </div>
        <div>
          <dt>Oracle</dt>
          <dd className="evo-num">{priceAt(coin, mark)}</dd>
        </div>
        <div>
          <dt>24 h</dt>
          <dd className="evo-num" data-tone={tone(change)}>
            {pct(change)}
          </dd>
        </div>
        <div>
          <dt>Funding · next</dt>
          <dd className="evo-num">
            <span data-tone={tone(n(f.rate))}>{num.rate(f.rate)}</span>{' '}
            <span className="evo-dim">
              <Countdown />
            </span>
          </dd>
        </div>
        <div>
          <dt>Open interest</dt>
          <dd className="evo-num">{num.volume(f.oi, 'USDC')}</dd>
        </div>
        <div>
          <dt>24 h volume</dt>
          <dd className="evo-num">{num.volume(c?.volume ?? '0', 'USDC')}</dd>
        </div>
      </dl>
    </div>
  );
}

/* ------------------------------------------------------------------ chart */

const GROUPS = [
  ['1', '1h'],
  ['4', '4h'],
  ['24', '1D'],
] as const;

function ChartPanel({
  coin,
  area,
  link,
  lines,
  peeking,
  ticketCoin,
  endPeek,
}: {
  coin: string;
  area: string;
  link: 'a' | 'b' | 'off';
  lines: ChartLine[];
  peeking: boolean;
  ticketCoin: string;
  endPeek: () => void;
}) {
  const [group, setGroup] = useState<'1' | '4' | '24'>('1');
  const [mode, setMode] = useState<'candles' | 'line'>('candles');
  return (
    <Panel
      area={area}
      name={`${coin} chart`}
      link={link}
      dashed={peeking}
      tabs={
        <>
          <span className="evo-panel__title">{area === 'chart2' ? `${coin}-PERP` : 'Chart'}</span>
          <Seg small label="Interval" value={group} set={setGroup} items={GROUPS} />
          <Seg
            small
            label="Chart type"
            value={mode}
            set={setMode}
            items={[
              ['candles', 'Candles'],
              ['line', 'Line'],
            ]}
          />
        </>
      }
      right={
        <>
          <button
            type="button"
            className="evo-chip"
            title="Indicators, drawings and alerts live on the classic chart in this trial"
            onClick={() => navigate(`/trade/futures?classic=1&symbol=${coin}-PERP`)}
          >
            Indicators
          </button>
          <button type="button" className="evo-chip" onClick={() => openForm({ form: 'alert', coin })}>
            <Icon name="bell" /> Alert
          </button>
        </>
      }
    >
      {peeking ? (
        <div className="evo-peek" role="status">
          <span>
            Peeking at <strong>{coin}</strong>. Your {ticketCoin} order is untouched and this chart is not linked to it.
          </span>
          <button type="button" className="evo-btn evo-btn--quiet" onClick={endPeek}>
            Back to {ticketCoin} <kbd>Esc</kbd>
          </button>
        </div>
      ) : null}
      <div className="evo-chart">
        <Chart coin={coin} mode={mode} group={Number(group)} lines={lines} bar="chart" />
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------------ book (V2) and tape (V3) */

function useRows(ref: React.RefObject<HTMLElement | null>, row: number, reserve: number, min: number) {
  const [rows, setRows] = useState(min);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => setRows(Math.max(min, Math.floor((el.clientHeight - reserve) / row)));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, row, reserve, min]);
  return rows;
}

export function BookPanel({ coin, area, compact = false }: { coin: string; area: string; compact?: boolean }) {
  const [tab, setTab] = useState<'book' | 'trades'>('book');
  const body = useRef<HTMLDivElement>(null);
  const perSide = Math.floor(useRows(body, 18, 22 + 26, 8) / 2);
  const live = useLive();
  const book = useMemo(() => bookOf(coin, perSide), [coin, perSide, live]);
  const max = Math.max(book.asks.at(-1)?.total ?? 1, book.bids.at(-1)?.total ?? 1);
  const m = liveOf(coin);
  const row = (l: { price: Scaled; lots: number; total: number }, side: 'ask' | 'bid') => (
    <div
      key={`${side}${l.price}`}
      className="evo-book__row"
      data-side={side}
      data-bar-row="book"
      data-bar-side={side}
      style={{ ['--depth' as string]: `${((l.total / max) * 100).toFixed(1)}%` }}
      onClick={() => document.dispatchEvent(new CustomEvent('evo:price', { detail: str(l.price) }))}
    >
      <span className="evo-num" data-bar-num>
        {priceAt(coin, l.price)}
      </span>
      <span className="evo-num" data-bar-num>
        {num.coin(lotsText(l.lots, book.lotScale))}
      </span>
      <span className="evo-num evo-dim" data-bar-num>
        {num.coin(lotsText(l.total, book.lotScale))}
      </span>
    </div>
  );
  return (
    <Panel
      area={area || undefined}
      className={compact ? 'evo-book evo-book--compact' : 'evo-book'}
      name="Order book"
      bar="book"
      link="a"
      tabs={
        <Tabs
          label="Book or trades"
          value={tab}
          set={setTab}
          items={[
            ['book', 'Book'],
            ['trades', 'Trades'],
          ]}
        />
      }
      right={<span className="evo-dim evo-small">{coin}</span>}
    >
      <div className="evo-book__body" ref={body}>
        {tab === 'book' ? (
          <>
            <div className="evo-book__head">
              <span>Price</span>
              <span>Size {coin}</span>
              <span>Total</span>
            </div>
            <div className="evo-book__side" data-side="ask">
              {[...book.asks].reverse().map((l) => row(l, 'ask'))}
            </div>
            <div className="evo-book__mid">
              <Live value={priceAt(coin, book.mid)} className={`evo-num evo-book__last`} num="mark" />
              <span className="evo-dim evo-num">Spread {priceAt(coin, book.spread)}</span>
            </div>
            <div className="evo-book__side" data-side="bid">
              {book.bids.map((l) => row(l, 'bid'))}
            </div>
          </>
        ) : (
          <>
            <div className="evo-book__head">
              <span>Price</span>
              <span>Size {coin}</span>
              <span>Time</span>
            </div>
            {(m?.trades ?? []).slice(0, perSide * 2 + 1).map((t) => (
              <div key={t.id} className="evo-book__row evo-tape" data-side={t.side === 'buy' ? 'bid' : 'ask'}>
                <span className="evo-num">{priceAt(coin, t.price)}</span>
                <span className="evo-num">{num.coin(lotsText(t.lots, book.lotScale))}</span>
                <span className="evo-num evo-dim">{new Date(t.at).toISOString().slice(11, 19)}</span>
              </div>
            ))}
          </>
        )}
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------------ ticket (V4) */

function Ticket({
  coin,
  draft,
  setDraft,
  review,
  sizeRef,
  peek,
}: {
  coin: string;
  draft: Draft;
  setDraft: (d: Draft) => void;
  review: (d: Draft) => void;
  sizeRef: React.RefObject<HTMLInputElement | null>;
  peek: string | null;
}) {
  const w = getWorld();
  const mark = markOf(coin);
  const pos = livePositions().find((p) => p.coin === coin);
  const lev = pos?.lev ?? 10;
  const limit = draft.type === 'limit' || draft.type === 'stop-limit';
  const at = limit && dec(draft.price) ? dec(draft.price)! : mark;
  const avail = n(w.cash.futures);
  const spec = specOf(draft, coin);
  const plan = spec ? planOf(spec) : null;
  const estimate = (re: RegExp) => {
    const line = plan?.lines.find((l) => re.test(l.label));
    return line ? line.value.replace(/, estimate on demo data$/, '').replace(/^about /, '≈ ') : '—';
  };
  const set = (p: Partial<Draft>) => setDraft({ ...draft, ...p });
  useEffect(() => {
    const take = (e: Event) => {
      const v = (e as CustomEvent<string>).detail;
      setDraft({ ...draft, type: draft.type === 'market' ? 'limit' : draft.type, price: v });
    };
    document.addEventListener('evo:price', take);
    return () => document.removeEventListener('evo:price', take);
  });
  const part = (share: bigint) => {
    const maxCoin = ratio(times(avail, BigInt(Math.round(lev)) * SCALE), at) ?? 0n;
    const v = (maxCoin * share) / 100n;
    set({
      size: draft.unit === 'coin' ? num.coin(str(v)).replace(/,/g, '') : str((times(v, at) / (SCALE / 100n)) * (SCALE / 100n)),
      unit: draft.unit,
    });
  };
  return (
    <Panel
      className="evo-ticket"
      bar="ticket"
      name={`Order ticket, ${coin}`}
      link="a"
      tabs={<span className="evo-panel__title">Order · {coin}-PERP</span>}
      right={<span className="evo-tag">{num.times(lev * 10_000)} Cross</span>}
    >
      <form
        className="evo-ticket__form"
        onSubmit={(e) => {
          e.preventDefault();
          review(draft);
        }}
      >
        <div className="evo-sides" role="radiogroup" aria-label="Side">
          <button type="button" role="radio" aria-checked={draft.side === 'long'} data-side="long" onClick={() => set({ side: 'long' })}>
            Long
          </button>
          <button type="button" role="radio" aria-checked={draft.side === 'short'} data-side="short" onClick={() => set({ side: 'short' })}>
            Short
          </button>
        </div>
        <div className="evo-ticket__row">
          <Seg
            small
            label="Order type"
            value={draft.type === 'market' || draft.type === 'limit' ? draft.type : 'more'}
            set={(v) => set({ type: v === 'more' ? 'stop-market' : (v as Draft['type']) })}
            items={[
              ['market', 'Market'],
              ['limit', 'Limit'],
              ['more', draft.type === 'market' || draft.type === 'limit' ? 'Stop' : TYPE_NAME[draft.type]],
            ]}
          />
          {draft.type !== 'market' && draft.type !== 'limit' ? (
            <select
              className="evo-select"
              aria-label="Stop type"
              value={draft.type}
              onChange={(e) => set({ type: e.target.value as Draft['type'] })}
            >
              <option value="stop-market">Stop market</option>
              <option value="stop-limit">Stop limit</option>
              <option value="trailing">Trailing stop</option>
              <option disabled>TWAP · not offered on this venue</option>
            </select>
          ) : (
            <span className="evo-dim evo-small" title="Leverage and margin mode are set on the venue">
              Set on the venue
            </span>
          )}
        </div>
        {draft.type !== 'market' ? (
          <label className="evo-field">
            <span>{draft.type.startsWith('stop') ? 'Trigger' : draft.type === 'trailing' ? 'Trail by' : 'Price'}</span>
            <input inputMode="decimal" value={draft.price} placeholder={price(mark)} onChange={(e) => set({ price: e.target.value })} />
            <button type="button" className="evo-field__unit" onClick={() => set({ price: str(mark) })} title="Use the mark price">
              Mark
            </button>
          </label>
        ) : null}
        <label className="evo-field">
          <span>Size</span>
          <input
            ref={sizeRef}
            data-bar-num
            inputMode="decimal"
            value={draft.size}
            placeholder="0"
            onChange={(e) => set({ size: e.target.value })}
            aria-describedby="evo-size-unit"
          />
          <button
            type="button"
            id="evo-size-unit"
            className="evo-field__unit"
            onClick={() => set({ unit: draft.unit === 'coin' ? 'usdc' : 'coin', size: '' })}
            title="Switch the unit"
          >
            {draft.unit === 'coin' ? coin : 'USDC'} <Icon name="swap" />
          </button>
        </label>
        <div className="evo-parts" aria-label="Share of what you can open">
          {[10n, 25n, 50n, 100n].map((s) => (
            <button key={String(s)} type="button" onClick={() => part(s)}>
              {String(s)}%
            </button>
          ))}
        </div>
        <div className="evo-ticket__checks">
          <label>
            <input type="checkbox" checked={draft.reduce} onChange={(e) => set({ reduce: e.target.checked })} /> Reduce only
          </label>
          <label aria-disabled={!limit}>
            <input type="checkbox" disabled={!limit} checked={draft.post} onChange={(e) => set({ post: e.target.checked })} /> Post only
          </label>
          <select
            className="evo-select evo-select--s"
            aria-label="Time in force"
            value={draft.tif}
            onChange={(e) => set({ tif: e.target.value as Draft['tif'] })}
          >
            <option value="GTC">GTC</option>
            <option value="IOC">IOC</option>
          </select>
        </div>
        <label className="evo-ticket__tpsl">
          <input type="checkbox" checked={draft.tpsl} onChange={(e) => set({ tpsl: e.target.checked })} /> Take profit and stop loss
        </label>
        {draft.tpsl ? (
          <div className="evo-ticket__pair">
            <label className="evo-field evo-field--s">
              <span>TP</span>
              <input inputMode="decimal" value={draft.tp} onChange={(e) => set({ tp: e.target.value })} placeholder="Price" />
            </label>
            <label className="evo-field evo-field--s">
              <span>SL</span>
              <input inputMode="decimal" value={draft.sl} onChange={(e) => set({ sl: e.target.value })} placeholder="Price" />
            </label>
          </div>
        ) : null}
        <dl className="evo-sum">
          {ESTIMATE_ROWS.map(([label, re]) => (
            <div key={label}>
              <dt>{plan?.lines.find((l) => re.test(l.label))?.label ?? label}</dt>
              <dd className="evo-num" data-bar-num>
                {estimate(re)}
              </dd>
            </div>
          ))}
          <div>
            <dt>Available</dt>
            <dd className="evo-num" data-bar-num>
              {usd(avail)}
            </dd>
          </div>
        </dl>
        <button type="submit" className="evo-review" data-side={draft.side} disabled={STOP_TYPES.has(draft.type)}>
          {STOP_TYPES.has(draft.type)
            ? 'Stop orders are not sent from this ticket'
            : draft.size.trim()
              ? `Review ${draft.side} ${draft.size.trim()} ${draft.unit === 'coin' ? coin : 'USDC'}`
              : `Review ${draft.side}`}
          <kbd>↵</kbd>
        </button>
        {peek ? (
          <p className="evo-ticket__note">
            The chart shows {peek}. This order stays on {coin}.
          </p>
        ) : null}
      </form>
    </Panel>
  );
}
function specOf(d: Draft, coin: string): PerpSpec | null {
  const typed = dec(d.size.trim() || null);
  if (typed === null || typed <= 0n || STOP_TYPES.has(d.type)) return null;
  const limit = d.type === 'limit';
  const at = limit && dec(d.price.trim() || null) ? dec(d.price.trim())! : markOf(coin);
  const lev = livePositions().find((p) => p.coin === coin)?.lev ?? 10;
  if (!entryForm(d.side, { kind: 'coin', coin })) return null;
  return {
    ...perpDraft(d.side === 'long' ? 'buy' : 'sell', coin),
    size: d.unit === 'coin' ? d.size.trim() : str(ratio(typed, at) ?? 0n),
    leverage: String(lev),
    type: limit ? 'limit' : 'market',
    ...(limit ? { price: d.price.trim() } : {}),
    reduceOnly: d.reduce,
  };
}
const ESTIMATE_ROWS = [
  ['Worst price', /^(Worst price|Limit price)$/],
  ['Margin, estimate', /^Margin/],
  ['Liquidation, estimate', /^Liquidation/],
  ['Fee, estimate', /^Fee/],
] as const;
const STOP_TYPES = new Set<Draft['type']>(['stop-market', 'stop-limit', 'trailing']);
const TYPE_NAME: Record<Draft['type'], string> = {
  market: 'Market',
  limit: 'Limit',
  'stop-market': 'Stop market',
  'stop-limit': 'Stop limit',
  trailing: 'Trailing',
};

/* ------------------------------------------------------------------ account (V7) */

function AccountPanel() {
  const a = account();
  const ratioPct = a.marginRatio === null ? 0 : Math.min(100, toNum(a.marginRatio) * 100);
  return (
    <Panel
      className="evo-account"
      bar="margin"
      name="Account"
      tabs={<span className="evo-panel__title">Account · Cross</span>}
      right={
        <button type="button" className="evo-chip" onClick={() => openForm({ form: 'deposit', method: 'crypto' })}>
          Deposit
        </button>
      }
    >
      <dl className="evo-sum evo-sum--account">
        <div>
          <dt>Equity</dt>
          <dd className="evo-num evo-strong">{usd(a.equity)}</dd>
        </div>
        <div>
          <dt>Unrealised P&L</dt>
          <dd className="evo-num" data-tone={tone(a.upnl)}>
            {usdSigned(a.upnl)}
          </dd>
        </div>
        <div>
          <dt>Available</dt>
          <dd className="evo-num">{usd(a.available)}</dd>
        </div>
        <div>
          <dt>Margin used</dt>
          <dd className="evo-num">{usd(a.used)}</dd>
        </div>
        <div>
          <dt>Leverage used</dt>
          <dd className="evo-num">{a.leverage === null ? '—' : `${num.coin(str(a.leverage)).slice(0, 4)}×`}</dd>
        </div>
      </dl>
      <div className="evo-health" title="Maintenance margin as a share of equity. At 100% positions are liquidated.">
        <div className="evo-health__label">
          <span>Margin ratio</span>
          <span className="evo-num">{ratioPct.toFixed(1)}%</span>
        </div>
        <div className="evo-health__bar">
          <i style={{ width: `${Math.max(2, ratioPct)}%` }} data-level={ratioPct > 60 ? 'high' : ratioPct > 30 ? 'mid' : 'low'} />
        </div>
      </div>
    </Panel>
  );
}

/* ------------------------------------------------------------------ positions (V5, V6, V11) */

type PosTab = 'positions' | 'orders' | 'history' | 'funding' | 'calc';

function PositionsPanel({
  area,
  selected,
  select,
  flatten: flat,
}: {
  area: string;
  selected: string | null;
  select: (s: string | null) => void;
  flatten: () => void;
}) {
  const [tab, setTab] = useState<PosTab>('positions');
  const w = getWorld();
  const list = livePositions();
  const total = list.reduce((s, p) => add(s, p.pnl), 0n);
  return (
    <Panel
      area={area}
      className="evo-pos"
      bar="positions"
      name="Positions and orders"
      tabs={
        <Tabs
          label="Positions and orders"
          value={tab}
          set={setTab}
          items={[
            [
              'positions',
              <>
                Positions <b className="evo-count">{list.length}</b>
              </>,
            ],
            [
              'orders',
              <>
                Open orders{' '}
                <b className="evo-count" data-bar="orders-count">
                  {w.orders.length}
                </b>
              </>,
            ],
            ['history', 'History'],
            ['funding', 'Funding'],
            ['calc', 'Calculator'],
          ]}
        />
      }
      right={
        <>
          <span className="evo-small evo-dim">
            Total{' '}
            <span className="evo-num" data-tone={tone(total)}>
              {usdSigned(total)}
            </span>
          </span>
          <button type="button" className="evo-chip evo-chip--danger" onClick={flat} disabled={!list.length}>
            Flatten <kbd title="Trial default key">{keyName('flatten')}</kbd>
          </button>
        </>
      }
    >
      {tab === 'positions' ? (
        <table className="evo-table">
          <colgroup>
            <col style={{ width: 128 }} />
            <col />
            <col />
            <col />
            <col />
            <col style={{ width: '17%' }} />
            <col />
            <col />
            <col style={{ width: 158 }} />
          </colgroup>
          <thead>
            <tr>
              <th>Market</th>
              <th>Size</th>
              <th>Value</th>
              <th>Entry</th>
              <th>Mark</th>
              <th>Unrealised P&L</th>
              <th>Liq. est.</th>
              <th>Margin</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {list.map((p) => (
              <PosRow key={p.symbol} p={p} selected={selected === p.symbol} select={() => select(p.symbol)} />
            ))}
          </tbody>
        </table>
      ) : tab === 'orders' ? (
        <table className="evo-table">
          <thead>
            <tr>
              <th>Market</th>
              <th>Side</th>
              <th>Type</th>
              <th>Price</th>
              <th>Size</th>
              <th>Filled</th>
              <th>Distance</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {w.orders.slice(0, 60).map((o) => {
              const mark = markOf(o.coin);
              const dist = mark === 0n ? null : ratio(n(o.price) - mark, mark);
              return (
                <tr key={o.id} data-thing={`order:${o.id}`} tabIndex={0}>
                  <td>
                    <span className="evo-mkt">
                      <CoinMark coin={o.coin} />
                      <b>{o.coin}</b>
                      <span className="evo-dim">PERP</span>
                    </span>
                  </td>
                  <td data-tone={o.side === 'buy' ? 'up' : 'down'}>{o.side === 'buy' ? 'Buy' : 'Sell'}</td>
                  <td>Limit · GTC</td>
                  <td className="evo-num">{num.price(o.price)}</td>
                  <td className="evo-num">
                    {num.coin(o.amount)} {o.coin}
                  </td>
                  <td className="evo-num evo-dim">0</td>
                  <td className="evo-num evo-dim">{pct(dist)}</td>
                  <td className="evo-actions">
                    <button
                      type="button"
                      className="evo-chip"
                      onClick={() => openForm({ form: 'cancel', id: o.id })}
                      aria-label={`Cancel the ${o.coin} order`}
                    >
                      Cancel
                    </button>
                    <More thing={`order:${o.id}`} label={`${o.coin} order`} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <div className="evo-empty">
          {tab === 'history'
            ? 'Order history, fills and the statement read from the venue. The demo account has no fills in this session yet.'
            : tab === 'funding'
              ? 'Funding is paid every hour. The demo account has no funding payments in this session yet.'
              : 'The calculator works out P&L, liquidation and the price you need, without placing anything. It opens in the box: press ⌘K and type “calculate”.'}
        </div>
      )}
    </Panel>
  );
}

function PosRow({ p, selected, select }: { p: LivePosition; selected: boolean; select: () => void }) {
  const guard = getWorld().protections[p.symbol];
  const liqGap = p.liq === null || p.mark === 0n ? null : ratio(p.liq - p.mark, p.mark);
  return (
    <tr
      data-thing={`position:${p.symbol}`}
      data-bar-row="position"
      tabIndex={0}
      aria-selected={selected}
      onClick={(e) => {
        if ((e.target as Element).closest('button')) return;
        select();
        navigate(`/trade/futures?symbol=${p.symbol}`, true);
      }}
    >
      <td>
        <span className="evo-mkt">
          <CoinMark coin={p.coin} />
          <b>{p.coin}</b>
          <span className="evo-side-tag" data-side={p.side}>
            {p.side === 'long' ? 'Long' : 'Short'} {num.times(p.leverageBps)}
          </span>
        </span>
      </td>
      <td className="evo-num" data-bar-num>
        {coinAmt(n(p.size))} <span className="evo-dim">{p.coin}</span>
      </td>
      <td className="evo-num" data-bar-num>
        {usd(p.value)}
      </td>
      <td className="evo-num" data-bar-num>
        {num.price(p.entryPrice)}
      </td>
      <td className="evo-num">
        <Live value={priceAt(p.coin, p.mark)} num="" />
      </td>
      <td className="evo-num" data-tone={tone(p.pnl)}>
        <Live value={usdSigned(p.pnl)} num="" />{' '}
        <span className="evo-pct" data-bar-num>
          {pct(p.pnlPct)}
        </span>
      </td>
      <td className="evo-num" data-bar-num title={liqGap === null ? undefined : `${pct(liqGap)} from the mark`}>
        {p.liq === null ? '—' : priceAt(p.coin, p.liq)}
      </td>
      <td className="evo-num" data-bar-num>
        {usd(n(p.margin))}
        {guard ? (
          <span className="evo-guard" title="Protected with a take profit or stop loss">
            {' '}
            ◆
          </span>
        ) : null}
      </td>
      <td className="evo-actions">
        <button
          type="button"
          className="evo-chip"
          onClick={() => openForm({ form: 'close', symbol: p.symbol, part: 'half' }, true)}
          aria-label={`Close half of the ${p.coin} position`}
        >
          Close 50%
        </button>
        <button
          type="button"
          className="evo-chip"
          onClick={() => openForm({ form: 'close', symbol: p.symbol, part: 'all' }, true)}
          aria-label={`Close the ${p.coin} position`}
        >
          Close
        </button>
        <More thing={`position:${p.symbol}`} label={`${p.coin} position`} />
      </td>
    </tr>
  );
}

/* ------------------------------------------------------------------ scanner, P&L, gallery */

function Watchlist({ area, current, className }: { area: string; current: string; className?: string }) {
  const w = useWorld();
  const coins = w.coins.filter((c) => c.perp).slice(0, 60);
  return (
    <Panel
      area={area}
      className={className}
      name="Markets"
      link="a"
      tabs={<span className="evo-panel__title">Markets · Perps</span>}
      right={<span className="evo-dim evo-small">{coins.length}</span>}
    >
      <table className="evo-table evo-table--watch">
        <thead>
          <tr>
            <th>Market</th>
            <th>Last</th>
            <th>24 h</th>
          </tr>
        </thead>
        <tbody>
          {coins.map((c) => (
            <tr
              key={c.coin}
              data-thing={`coin:${c.coin}`}
              tabIndex={0}
              aria-selected={c.coin === current}
              onClick={() => navigate(`/trade/futures?symbol=${c.perp}`, true)}
            >
              <td>
                <span className="evo-mkt">
                  <CoinMark coin={c.coin} />
                  <b>{c.coin}</b>
                </span>
              </td>
              <td className="evo-num">
                <Live value={num.price(c.last)} />
              </td>
              <td className="evo-num" data-tone={tone(n(c.change))}>
                {pct(n(c.change))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

function PnlPanel({ area }: { area: string }) {
  const a = account();
  const list = livePositions();
  return (
    <Panel area={area} name="Account P&L" tabs={<span className="evo-panel__title">Account P&L · today</span>}>
      <div className="evo-pnl">
        <div className="evo-pnl__big">
          <span className="evo-dim">Unrealised now</span>
          <strong className="evo-num" data-tone={tone(a.upnl)}>
            {usdSigned(a.upnl)}
          </strong>
          <span className="evo-dim evo-small">
            on {usd(a.notional)} open across {list.length} positions
          </span>
        </div>
        <div className="evo-pnl__bars">
          {list.map((p) => {
            const share =
              a.upnl === 0n ? 0 : Math.min(100, Math.abs(toNum(p.pnl)) / Math.max(1, ...list.map((x) => Math.abs(toNum(x.pnl))))) * 100;
            return (
              <div key={p.symbol} className="evo-pnl__bar">
                <span>
                  <CoinMark coin={p.coin} /> {p.coin}
                </span>
                <span className="evo-pnl__track">
                  <i data-tone={tone(p.pnl)} style={{ width: `${share}%` }} />
                </span>
                <span className="evo-num" data-tone={tone(p.pnl)}>
                  {usdSigned(p.pnl)}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </Panel>
  );
}

function ClosedPanel({ area }: { area: string }) {
  return (
    <Panel area={area} name="Closed trades" tabs={<span className="evo-panel__title">Closed trades</span>}>
      <div className="evo-empty">Trades you close in this session show here with their result and fees. Nothing closed yet.</div>
    </Panel>
  );
}

function Gallery({ close, go }: { close: () => void; go: (p: Preset | 'classic') => void }) {
  return (
    <div className="evo-float evo-gallery" role="dialog" aria-label="Panels">
      <div className="evo-look__head">
        <strong>Panels</strong>
        <span>Every panel of today’s desk, and where it lives.</span>
      </div>
      <ul>
        {GALLERY.map(([name, what, where]) => (
          <li key={name}>
            <button
              type="button"
              onClick={() => {
                go(where);
                close();
              }}
            >
              <b>{name}</b>
              <span>{what}</span>
              <em>{where === 'classic' ? 'Classic desk' : PRESETS.find(([id]) => id === where)![1]}</em>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export const deskTitle = (search: string) =>
  `${coinName((new URLSearchParams(search).get('symbol') ?? 'BTC-PERP').split('-')[0]!)} · Pro Desk`;
