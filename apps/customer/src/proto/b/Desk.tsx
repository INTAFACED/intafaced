import { useRef, useState } from 'react';
import { marketCoin, marketName } from '../../data/market-name';
import { useInterval, useResizeObserver, useWhenSet } from '../../shared/outside';
import { useFetched } from './fetched';
import { navigate, useLocation } from '../../app/location';
import { str } from '../../data/decimal';
import { apply, getWorld } from '../box/store';
import { doAction, openBox, say } from '../box/ui';
import { Chart, type Level, type Span } from './Chart';
import { account, livePositions, markOf, useLive } from './data';
import { compact, pct, price, size, usd, UNKNOWN } from './fmt';
import { bookOf, liveOf, num } from './live';
import { CoinBadge, Dots, Kbd, Panel, Seg, Signed, Tab, Tick } from './parts';
import { draftLive, editDraft, getWs, setWs, useWs, type Draft } from './ws';
import { openFlatten, openPerpReview, perpSpecOf } from './review';
import { planOf } from '../box/plan';

const symbolCoin = (search: string) => {
  const s = new URLSearchParams(search).get('symbol');
  return s ? marketCoin(s).toLocaleUpperCase('en') : null;
};

function useDeskCoin() {
  const at = useLocation();
  const ws = useWs();
  const asked = symbolCoin(at.split('?')[1] ?? '');
  useWhenSet(asked || null, (asked) => {
    if (!getWorld().coins.some((c) => c.coin === asked)) return;
    const s = getWs();
    if (asked === s.linked) {
      if (s.peek) setWs({ peek: null });
      return;
    }
    if (draftLive(s.draft)) {
      if (s.peek !== asked) setWs({ peek: asked });
    } else setWs({ linked: asked, peek: null });
  });
  return { linked: ws.linked, shown: ws.peek ?? ws.linked, peek: ws.peek };
}

export function endPeek() {
  const s = getWs();
  if (!s.peek) return false;
  setWs({ peek: null });
  navigate(`/trade/futures?symbol=${s.linked}-PERP`, true);
  return true;
}

function MarketHeader({ coin, peek }: { coin: string; peek: boolean }) {
  useLive();
  const c = getWorld().coins.find((x) => x.coin === coin);
  const l = liveOf(coin);
  const mark = markOf(coin);
  const change = l ? (l.last - l.open) / l.open : num(c?.change);
  const [left, setLeft] = useState(0);
  useInterval(() => setLeft((x) => x + 1), 1000);
  const secs = 3600 - ((Math.floor(performance.now() / 1000) + 1458) % 3600);
  void left;
  return (
    <div className="wb-mh" data-bar="header" data-peek={peek || undefined}>
      <button type="button" className="wb-mh__sym" data-thing={`coin:${coin}`} onClick={() => openBox()}>
        <CoinBadge coin={coin} />
        <span className="wb-mh__name">{coin}-PERP</span>
        <span className="wb-mh__caret" aria-hidden="true">
          ⌄
        </span>
      </button>
      <span className="wb-mh__price">
        <Tick coin={coin} mark>
          {price(mark)}
        </Tick>
      </span>
      <dl className="wb-mh__stats">
        <div>
          <dt>24h</dt>
          <dd>
            <Signed v={change}>{pct(change)}</Signed>
          </dd>
        </div>
        <div>
          <dt>Mark</dt>
          <dd>{price(mark)}</dd>
        </div>
        <div>
          <dt>Oracle</dt>
          <dd data-tip="The demo data has no oracle price">{UNKNOWN}</dd>
        </div>
        <div className="wb-mh__range">
          <dt>24h high / low</dt>
          <dd>
            {price(l?.high ?? NaN)} / {price(l?.low ?? NaN)}
          </dd>
        </div>
        <div>
          <dt>24h volume</dt>
          <dd>{compact(num(c?.volume))} USDC</dd>
        </div>
        <div>
          <dt>Funding</dt>
          <dd data-tip="The demo data has no funding rate; the countdown is to the next hourly payment">
            {UNKNOWN}{' '}
            <span className="wb-dim">{`${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`}</span>
          </dd>
        </div>
        <div>
          <dt>Open interest</dt>
          <dd data-tip="The demo data has no open interest">{UNKNOWN}</dd>
        </div>
      </dl>
    </div>
  );
}

function ChartPanel({ coin, linked, peek, second }: { coin: string; linked: string; peek: boolean; second?: boolean }) {
  useLive();
  const [span, setSpan] = useState<Span>('1W');
  const [mode, setMode] = useState<'line' | 'candles'>('candles');
  const levels: Level[] = [];
  const p = livePositions().find((x) => x.coin === coin);
  if (p) {
    levels.push({
      price: p.entry,
      label: `${p.side === 'long' ? 'Long' : 'Short'} ${size(p.qty)}  ${p.pnl >= 0 ? '+' : '−'}${usd(Math.abs(p.pnl))}`,
      tone: 'entry',
    });
    if (Number.isFinite(p.liq)) levels.push({ price: p.liq, label: `Liq. ${price(p.liq)}`, tone: 'liq' });
  }
  for (const o of getWorld().orders.filter((x) => x.coin === coin))
    levels.push({
      price: num(o.price),
      label: `${o.side === 'buy' ? 'Buy' : 'Sell'} ${size(num(o.amount))} @ ${price(num(o.price))}`,
      tone: 'order',
    });
  const prot = p ? getWorld().protections[p.symbol] : undefined;
  if (prot?.takeProfit) levels.push({ price: num(prot.takeProfit), label: 'TP', tone: 'tp' });
  if (prot?.stopLoss) levels.push({ price: num(prot.stopLoss), label: 'SL', tone: 'sl' });
  return (
    <Panel
      label={`${coin} chart`}
      className="wb-chartp"
      data-peek={peek ? 'true' : undefined}
      tabs={
        <>
          {peek ? (
            <span className="wb-peekflag" role="status">
              Peeking {coin} · not linked to your {linked} ticket <Kbd>esc</Kbd> back
            </span>
          ) : (
            <span className="wb-link" data-tip={`Linked to the order ticket: ${linked}`}>
              <i aria-hidden="true" />
              {second ? `${coin}` : `Linked · ${coin}`}
            </span>
          )}
          <Seg
            label="Range"
            value={span}
            onChange={setSpan}
            options={
              [
                ['1D', '1D'],
                ['1W', '1W'],
                ['All', '10D'],
              ] as const
            }
          />
          <Seg
            label="Chart type"
            value={mode}
            onChange={setMode}
            options={
              [
                ['candles', 'Candles'],
                ['line', 'Line'],
              ] as const
            }
          />
          <button
            type="button"
            className="wb-ghost"
            data-tip="Indicators, drawings, alerts on the chart and chart settings stay as on today's desk; this trial doesn't draw them"
          >
            Indicators
          </button>
          <button type="button" className="wb-ghost" onClick={() => doAction('alert', { kind: 'coin', coin })}>
            Alert
          </button>
        </>
      }
      tools={
        !second && (
          <>
            <button type="button" className="wb-quick wb-quick--long" onClick={() => startTicket('long')}>
              Long
            </button>
            <button type="button" className="wb-quick wb-quick--short" onClick={() => startTicket('short')}>
              Short
            </button>
          </>
        )
      }
      flush
    >
      <Chart coin={coin} span={span} mode={mode} levels={levels} />
    </Panel>
  );
}

function startTicket(side: Draft['side']) {
  editDraft({ side });
  requestAnimationFrame(() => document.querySelector<HTMLInputElement>('#wb-size')?.focus());
}

function Book({ coin }: { coin: string }) {
  useLive();
  const [tab, setTab] = useState<'book' | 'trades'>('book');
  const body = useRef<HTMLDivElement>(null);
  const [levels, setLevels] = useState(10);
  useResizeObserver(body, () => {
    const el = body.current;
    if (el) setLevels(Math.max(4, Math.floor((el.clientHeight - 20 - 26) / 2 / 18)));
  });
  const b = bookOf(coin, levels);
  const max = b ? Math.max(b.asks.at(-1)!.total, b.bids.at(-1)!.total) : 1;
  const tape = liveOf(coin)?.tape ?? [];
  const pick = (p: number) => {
    editDraft({ type: 'limit', price: String(p) });
  };
  return (
    <Panel
      label="Order book"
      className="wb-bookp"
      data-bar="book"
      tabs={
        <>
          <Tab on={tab === 'book'} onClick={() => setTab('book')}>
            Book
          </Tab>
          <Tab on={tab === 'trades'} onClick={() => setTab('trades')}>
            Trades
          </Tab>
        </>
      }
      tools={
        <span className="wb-dim" data-tip="Drawn around the demo price; not a venue's book">
          demo
        </span>
      }
      flush
    >
      <div className="wb-book" ref={body} data-levels={levels}>
        {tab === 'book' ? (
          <>
            <div className="wb-book__head">
              <span>Price</span>
              <span>Size {coin}</span>
              <span>Total</span>
            </div>
            <div className="wb-book__side wb-book__side--asks">
              {b?.asks
                .slice()
                .reverse()
                .map((r) => (
                  <button
                    type="button"
                    key={r.price}
                    className="wb-lvl wb-lvl--ask"
                    data-bar-row="book"
                    data-bar-side="ask"
                    onClick={() => pick(r.price)}
                    style={{ ['--d' as string]: `${(r.total / max) * 100}%` }}
                  >
                    <span data-bar-num="">{price(r.price)}</span>
                    <span data-bar-num="">{size(r.size)}</span>
                    <span data-bar-num="">{size(r.total)}</span>
                  </button>
                ))}
            </div>
            <div className="wb-book__mid">
              <span className={`wb-book__last wb-${(liveOf(coin)?.dir ?? 0) >= 0 ? 'gain' : 'down'}`}>
                {(liveOf(coin)?.dir ?? 0) >= 0 ? '↑' : '↓'} {price(b?.mid ?? NaN)}
              </span>
              <span className="wb-dim">Spread {price(b?.spread ?? NaN)}</span>
            </div>
            <div className="wb-book__side">
              {b?.bids.map((r) => (
                <button
                  type="button"
                  key={r.price}
                  className="wb-lvl wb-lvl--bid"
                  data-bar-row="book"
                  data-bar-side="bid"
                  onClick={() => pick(r.price)}
                  style={{ ['--d' as string]: `${(r.total / max) * 100}%` }}
                >
                  <span data-bar-num="">{price(r.price)}</span>
                  <span data-bar-num="">{size(r.size)}</span>
                  <span data-bar-num="">{size(r.total)}</span>
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="wb-book__head">
              <span>Price</span>
              <span>Size {coin}</span>
              <span>Age</span>
            </div>
            <div className="wb-tape">
              {tape.slice(0, levels * 2 + 1).map((t, i) => (
                <div key={i} className={`wb-lvl wb-lvl--${t.side === 'buy' ? 'bid' : 'ask'}`}>
                  <span>{price(t.price)}</span>
                  <span>{size(t.size)}</span>
                  <span className="wb-dim">{Math.max(0, Math.round((performance.now() - t.at) / 1000))}s</span>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </Panel>
  );
}

const ESTIMATE_SUFFIX = /, estimate on demo data$/;

export function estimate(coin: string, d: Draft) {
  const mark = markOf(coin);
  const at = d.type === 'market' ? mark : num(d.price);
  const raw = num(d.size);
  const qty = d.unit === 'coin' ? raw : raw / at;
  const value = qty * at;
  const p = getWorld().positions.find((x) => x.coin === coin);
  const lev = p ? p.leverageBps / 10_000 : 10;
  const margin = value / lev;
  const problem =
    !Number.isFinite(raw) || raw <= 0
      ? 'Enter a size'
      : d.type !== 'market' && !(at > 0)
        ? 'Enter a price'
        : value < 10
          ? 'The least you can trade is 10 USDC'
          : margin > account().free
            ? 'Not enough available margin'
            : null;
  return { mark, at, qty, value, lev, margin, problem };
}

function Ticket({ coin }: { coin: string }) {
  useLive();
  const { draft: d, peek } = useWs();
  const e = estimate(coin, d);
  const spec = perpSpecOf(coin);
  const estimateLines = ((spec && planOf(spec)?.lines) || []).filter((l) => l.label !== 'Order');
  const acct = account();
  const field = (k: keyof Draft) => ({
    value: String(d[k]),
    onChange: (ev: React.ChangeEvent<HTMLInputElement>) => editDraft({ [k]: ev.target.value.replace(/[^0-9.]/g, '') } as Partial<Draft>),
  });
  const pctOf = (f: number) => {
    const max = (acct.free * e.lev) / (d.type === 'market' ? e.mark : e.at || e.mark);
    editDraft({ unit: 'coin', size: String(Math.round(max * f * 1e4) / 1e4) });
  };
  return (
    <Panel label={`Order ticket, ${coin}`} className="wb-ticket" data-bar="ticket" data-linked={peek ? 'held' : undefined}>
      <div className="wb-ticket__top">
        <span className="wb-link" data-tip="This ticket is linked to the desk's market">
          <i aria-hidden="true" />
          {coin}-PERP
        </span>
        <span className="wb-dim">10× Cross on the venue</span>
      </div>
      <div className="wb-side" role="group" aria-label="Side">
        <button type="button" aria-pressed={d.side === 'long'} data-side="long" onClick={() => editDraft({ side: 'long' })}>
          Long <Kbd>B</Kbd>
        </button>
        <button type="button" aria-pressed={d.side === 'short'} data-side="short" onClick={() => editDraft({ side: 'short' })}>
          Short <Kbd>S</Kbd>
        </button>
      </div>
      <div className="wb-types">
        <Seg
          label="Order type"
          value={d.type}
          onChange={(type) => editDraft({ type })}
          options={
            [
              ['market', 'Market'],
              ['limit', 'Limit'],
              ['stop', 'Stop'],
            ] as const
          }
        />
        <button type="button" className="wb-ghost" data-tip="Stop limit, trailing stop and TWAP stay as on today's desk">
          More ⌄
        </button>
      </div>
      {d.type !== 'market' && (
        <label className="wb-field">
          <span>{d.type === 'stop' ? 'Trigger' : 'Price'}</span>
          <input inputMode="decimal" placeholder={price(e.mark)} {...field('price')} />
          <button type="button" className="wb-unit" onClick={() => editDraft({ price: String(markOf(coin)) })}>
            Mid
          </button>
        </label>
      )}
      <label className="wb-field">
        <span>Size</span>
        <input id="wb-size" inputMode="decimal" placeholder="0.00" autoComplete="off" {...field('size')} />
        <button
          type="button"
          className="wb-unit"
          data-tip="Switch the unit"
          onClick={() => editDraft({ unit: d.unit === 'coin' ? 'usdc' : 'coin', size: '' })}
        >
          {d.unit === 'coin' ? coin : 'USDC'} ⇅
        </button>
      </label>
      <div className="wb-chips">
        {[0.1, 0.25, 0.5, 1].map((f) => (
          <button key={f} type="button" onClick={() => pctOf(f)}>
            {f * 100}%
          </button>
        ))}
      </div>
      <div className="wb-checks">
        <label>
          <input type="checkbox" checked={d.reduceOnly} onChange={(ev) => editDraft({ reduceOnly: ev.target.checked })} /> Reduce only
        </label>
        <label>
          <input type="checkbox" checked={d.tpsl} onChange={(ev) => editDraft({ tpsl: ev.target.checked })} /> TP / SL
        </label>
        <span className="wb-dim">GTC</span>
      </div>
      {d.tpsl && (
        <div className="wb-tpsl">
          <label className="wb-field">
            <span>TP</span>
            <input inputMode="decimal" placeholder="Price" {...field('tp')} />
          </label>
          <label className="wb-field">
            <span>SL</span>
            <input inputMode="decimal" placeholder="Price" {...field('sl')} />
          </label>
        </div>
      )}
      <p className="wb-est__note">Estimates on demo data, from the review</p>
      <dl className="wb-est">
        <div>
          <dt>Order value</dt>
          <dd data-bar-num="">{Number.isFinite(e.value) && e.value > 0 ? `${usd(e.value)} USDC` : UNKNOWN}</dd>
        </div>
        {estimateLines.map((l) => (
          <div key={l.label}>
            <dt>{l.label}</dt>
            <dd data-bar-num="" className={l.tone === 'warn' ? 'wb-warn' : undefined}>
              {e.problem ? UNKNOWN : l.value.replace(ESTIMATE_SUFFIX, '')}
            </dd>
          </div>
        ))}
        <div>
          <dt>Available</dt>
          <dd data-bar-num="">{usd(acct.free)} USDC</dd>
        </div>
      </dl>
      <button
        type="button"
        className="wb-review"
        data-side={d.side}
        disabled={Boolean(e.problem)}
        data-tip={e.problem ?? undefined}
        onClick={() => openPerpReview(coin)}
      >
        {e.problem ?? `Review ${d.side} ${size(e.qty)} ${coin}`}
      </button>
    </Panel>
  );
}

function closeFees() {
  const bps = num(getWorld().feeBps.perp);
  if (!Number.isFinite(bps)) return 'not known';
  return `${usd(livePositions().reduce((t, p) => t + p.value, 0) * (bps / 10_000))} USDC`;
}

function Health() {
  useLive();
  const a = account();
  const r = a.ratio;
  const label = !Number.isFinite(r) ? UNKNOWN : r < 0.2 ? 'Healthy' : r < 0.5 ? 'Watch' : 'At risk';
  return (
    <section className="wb-panel wb-health" aria-label="Account margin health" data-bar="margin" data-thing="balance:futures">
      <div className="wb-health__row">
        <span className="wb-label">Futures account</span>
        <span className={`wb-pill wb-pill--${label === 'Healthy' ? 'ok' : label === 'Watch' ? 'warn' : 'bad'}`}>{label}</span>
      </div>
      <div className="wb-health__eq">
        <span>{usd(a.equity)}</span>
        <small>USDC equity</small>
      </div>
      <div
        className="wb-meter"
        role="meter"
        aria-label="Margin ratio"
        aria-valuenow={Math.round(r * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <i style={{ inlineSize: `${Math.min(100, r * 100 * 2)}%` }} />
      </div>
      <dl className="wb-kv">
        <div>
          <dt>Margin ratio</dt>
          <dd>{pct(r, false)}</dd>
        </div>
        <div>
          <dt>Unrealised P&amp;L</dt>
          <dd>
            <Signed v={a.upnl}>{usd(a.upnl, true)}</Signed>
          </dd>
        </div>
        <div>
          <dt>Margin used</dt>
          <dd>{usd(a.used)}</dd>
        </div>
        <div>
          <dt>Available</dt>
          <dd>{usd(a.free)}</dd>
        </div>
      </dl>
      <dl className="wb-est wb-health__what">
        <div>
          <dt>If every stop hits</dt>
          <dd data-tip="No stops are set on your positions">no stops set</dd>
        </div>
        <div>
          <dt>If every target hits</dt>
          <dd data-tip="No targets are set on your positions">no targets set</dd>
        </div>
        <div>
          <dt>Fees to close everything</dt>
          <dd>{closeFees()}</dd>
        </div>
        <div>
          <dt>Maintenance margin</dt>
          <dd>{usd(a.maintenance)}</dd>
        </div>
      </dl>
      <div className="wb-health__keys">
        <button type="button" className="wb-btn" onClick={() => doAction('deposit', { kind: 'balance', account: 'futures' })}>
          Deposit
        </button>
        <button type="button" className="wb-btn" onClick={() => doAction('move', { kind: 'balance', account: 'futures' })}>
          Move
        </button>
        <button type="button" className="wb-btn wb-btn--danger" onClick={openFlatten} data-tip="Opens the flatten review">
          Flatten <Kbd>F</Kbd>
        </button>
      </div>
    </section>
  );
}

type Fill = {
  fillId: string;
  symbol: string;
  side: string;
  price: string;
  amount: string;
  venueFee: string;
  filledAt: string;
  realisedPnl: string | null;
};
export const FILLS = '/api/v1/venue/fills';
export const fillsOf = (json: unknown): Fill[] => (json as { value?: Fill[] }).value ?? [];

function Positions({ onPick }: { onPick: (coin: string) => void }) {
  const w = useLive();
  const [tab, setTab] = useState<'positions' | 'orders' | 'history' | 'funding' | 'calc'>('positions');
  const got = useFetched(tab === 'history' ? FILLS : null, fillsOf);
  const ps = livePositions();
  return (
    <Panel
      label="Positions and orders"
      data-bar="positions"
      className="wb-posp"
      tabs={
        <>
          <Tab on={tab === 'positions'} onClick={() => setTab('positions')} count={ps.length}>
            Positions
          </Tab>
          <Tab on={tab === 'orders'} onClick={() => setTab('orders')} count={w.orders.length} bar="orders-count">
            Open orders
          </Tab>
          <Tab on={tab === 'history'} onClick={() => setTab('history')}>
            History
          </Tab>
          <Tab on={tab === 'funding'} onClick={() => setTab('funding')}>
            Funding
          </Tab>
          <Tab on={tab === 'calc'} onClick={() => setTab('calc')}>
            Calculator
          </Tab>
        </>
      }
      tools={
        tab === 'positions' && ps.length > 0 ? (
          <button type="button" className="wb-ghost" onClick={openFlatten}>
            Close all… <Kbd>F</Kbd>
          </button>
        ) : null
      }
      flush
    >
      {tab === 'positions' && (
        <table className="wb-table">
          <thead>
            <tr>
              <th>Market</th>
              <th>Size</th>
              <th>Value</th>
              <th>Entry</th>
              <th>Mark</th>
              <th>P&amp;L (ROE)</th>
              <th>Liq.</th>
              <th>Margin</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {ps.map((p) => (
              <tr key={p.symbol} data-bar-row="position" data-thing={`position:${p.symbol}`} onClick={() => onPick(p.coin)}>
                <td>
                  <span className="wb-mkt">
                    <CoinBadge coin={p.coin} />
                    {p.coin}
                    <span className={`wb-sidetag wb-sidetag--${p.side}`}>
                      {p.side === 'long' ? 'Long' : 'Short'} {p.lev}×
                    </span>
                  </span>
                </td>
                <td data-bar-num="">{size(p.qty)}</td>
                <td data-bar-num="">{usd(p.value)}</td>
                <td data-bar-num="">{price(p.entry)}</td>
                <td data-bar-num="">
                  <Tick coin={p.coin}>{price(p.mark)}</Tick>
                </td>
                <td data-bar-num="">
                  <Signed v={p.pnl}>
                    {usd(p.pnl, true)} <small>({pct(p.pnlPct)})</small>
                  </Signed>
                </td>
                <td className="wb-down-soft" data-bar-num="">
                  {price(p.liq)}
                </td>
                <td data-bar-num="">{usd(p.marginNum)}</td>
                <td className="wb-rowkeys" onClick={(ev) => ev.stopPropagation()}>
                  <button type="button" className="wb-mini" onClick={() => doAction('close-half', { kind: 'position', symbol: p.symbol })}>
                    ½
                  </button>
                  <button type="button" className="wb-mini" onClick={() => doAction('close-all', { kind: 'position', symbol: p.symbol })}>
                    Close
                  </button>
                  <Dots thing={`position:${p.symbol}`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {tab === 'orders' && (
        <table className="wb-table">
          <thead>
            <tr>
              <th>Market</th>
              <th>Side</th>
              <th>Type</th>
              <th>Price</th>
              <th>Amount</th>
              <th>Value</th>
              <th>From mark</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {w.orders.map((o) => {
              const m = markOf(o.coin);
              return (
                <tr key={o.id} data-thing={`order:${o.id}`}>
                  <td>
                    <span className="wb-mkt">
                      <CoinBadge coin={o.coin} />
                      {o.coin}
                    </span>
                  </td>
                  <td className={o.side === 'buy' ? 'wb-up' : 'wb-down'}>{o.side === 'buy' ? 'Buy' : 'Sell'}</td>
                  <td>Limit</td>
                  <td>{price(num(o.price))}</td>
                  <td>{size(num(o.amount), o.coin)}</td>
                  <td>{usd(num(o.price) * num(o.amount))}</td>
                  <td>{pct((num(o.price) - m) / m)}</td>
                  <td className="wb-rowkeys">
                    <button
                      type="button"
                      className="wb-mini"
                      aria-label={`Cancel order ${o.id}`}
                      onClick={() => {
                        apply.cancel(o.id);
                        say(`Cancelled your ${o.side} of ${size(num(o.amount), o.coin)}`, 'Demo: nothing was sent');
                      }}
                    >
                      ✕
                    </button>
                    <Dots thing={`order:${o.id}`} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {tab === 'history' && (
        <table className="wb-table">
          <thead>
            <tr>
              <th>Filled</th>
              <th>Market</th>
              <th>Side</th>
              <th>Price</th>
              <th>Amount</th>
              <th>Fee</th>
            </tr>
          </thead>
          <tbody>
            {got.status === 'failed' && (
              <tr>
                <td colSpan={6} className="wb-dim">
                  Your history could not load.
                </td>
              </tr>
            )}
            {(got.status === 'ready' ? got.data : []).map((f) => (
              <tr key={f.fillId}>
                <td className="wb-dim">{f.filledAt.slice(5, 16).replace('T', ' ')} UTC</td>
                <td>{marketName(f.symbol)}</td>
                <td className={f.side === 'buy' ? 'wb-up' : 'wb-down'}>{f.side === 'buy' ? 'Buy' : 'Sell'}</td>
                <td>{price(num(f.price))}</td>
                <td>{size(num(f.amount))}</td>
                <td>{usd(num(f.venueFee))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {tab === 'funding' && <p className="wb-empty">No funding payments in the demo data yet.</p>}
      {tab === 'calc' && (
        <p className="wb-empty">The P&amp;L and liquidation calculator stays as on today's desk; this trial doesn't draw it.</p>
      )}
    </Panel>
  );
}

function Watch() {
  useLive();
  const coins = getWorld()
    .coins.filter((c) => c.perp)
    .slice(0, 8);
  return (
    <Panel label="Watchlist" className="wb-watchp" tabs={<span className="wb-label">Watchlist</span>} flush>
      {coins.map((c) => {
        const l = liveOf(c.coin);
        const ch = l ? (l.last - l.open) / l.open : num(c.change);
        return (
          <button
            type="button"
            key={c.coin}
            className="wb-wrow"
            data-thing={`coin:${c.coin}`}
            onClick={() => navigate(`/trade/futures?symbol=${c.perp}`)}
          >
            <CoinBadge coin={c.coin} />
            <span>{c.coin}</span>
            <Tick coin={c.coin}>{price(markOf(c.coin))}</Tick>
            <Signed v={ch}>{pct(ch)}</Signed>
          </button>
        );
      })}
    </Panel>
  );
}

export function Desk() {
  const { linked, shown, peek } = useDeskCoin();
  const { preset } = useWs();
  const pickRow = (coin: string) => navigate(`/trade/futures?symbol=${coin}-PERP`);
  const lines = getWorld().lines[shown];
  void lines;
  return (
    <div className="wb-desk" data-preset={preset}>
      <div className="wb-desk__chart">
        <MarketHeader coin={shown} peek={Boolean(peek)} />
        <div className="wb-desk__charts">
          <ChartPanel coin={shown} linked={linked} peek={Boolean(peek)} />
          {preset === 'two-charts' && <ChartPanel coin={shown === 'ETH' ? 'BTC' : 'ETH'} linked={linked} peek={false} second />}
        </div>
      </div>
      {preset !== 'chart-focus' && (
        <div className="wb-desk__book">
          <Book coin={shown} />
        </div>
      )}
      <div className="wb-desk__ticket">
        <Ticket coin={linked} />
        <Health />
      </div>
      <div className="wb-desk__pos">
        <Positions onPick={pickRow} />
        {preset === 'chart-focus' && <Watch />}
      </div>
    </div>
  );
}

export const sparkOf = (coin: string) => (getWorld().lines[coin] ?? []).map((v) => Number(str(v)));
