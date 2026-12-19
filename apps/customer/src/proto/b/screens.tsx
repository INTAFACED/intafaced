import { useEffect, useMemo, useState } from 'react';
import { navigate, useLocation } from '../../app/location';
import { coinName, getWorld } from '../box/store';
import { pin, useMine } from '../box/mine';
import { thingOf, nameOf, exists, isStarred } from '../box/actions';
import { doAction, openBox } from '../box/ui';
import { Chart, type Span } from './Chart';
import { account, livePositions, markOf, useLive } from './data';
import { sparkOf } from './Desk';
import { compact, pct, price, size, usd } from './fmt';
import { liveOf, num } from './live';
import { CoinMark, Dots, Kbd, Panel, Seg, Signed, Spark, Tab, Tick } from './parts';

const changeOf = (coin: string) => {
  const l = liveOf(coin);
  if (l) return (l.last - l.open) / l.open;
  return num(getWorld().coins.find((c) => c.coin === coin)?.change);
};

/* ───────────── Morning check (Home) ───────────── */

type Point = { at: string; valueUsd: string };
const RANGES = { '1D': 1, '1W': 7, '1M': 30, '3M': 90 } as const;
type Range = keyof typeof RANGES;

function ValueLine({ points }: { points: number[] }) {
  if (points.length < 2) return <div className="wb-valueline" />;
  const w = 600;
  const h = 120;
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const xy = points.map((v, i) => [(i / (points.length - 1)) * w, 4 + (h - 8) * (1 - (v - lo) / (hi - lo || 1))] as const);
  const d = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join('');
  return (
    <svg className="wb-valueline" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-label="Total balance over time" role="img">
      <defs>
        <linearGradient id="wb-vl" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--wb-up)" stopOpacity="0.22" />
          <stop offset="1" stopColor="var(--wb-up)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${d}L${w},${h}L0,${h}Z`} fill="url(#wb-vl)" />
      <path d={d} fill="none" stroke="var(--wb-up)" strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Balance() {
  useLive();
  const [range, setRange] = useState<Range>('1D');
  const [pts, setPts] = useState<number[]>([]);
  useEffect(() => {
    const from = new Date(Date.now() - RANGES[range] * 86_400_000).toISOString();
    void fetch(`/api/bank/trpc/portfolio.valueOverTime?input=${encodeURIComponent(JSON.stringify({ from }))}`)
      .then((r) => r.json())
      .then((j: { result?: { data?: { points?: Point[] } } }) => setPts((j.result?.data?.points ?? []).map((p) => num(p.valueUsd))))
      .catch(() => setPts([]));
  }, [range]);
  const a = account();
  const total = a.total;
  // The demo's history ends at its own total; scale its shape so it ends at today's live total.
  const k = pts.length ? total / pts[pts.length - 1]! : 1;
  const line = pts.map((v) => v * k);
  const first = line[0] ?? total;
  const chg = total - first;
  return (
    <Panel
      label="Total balance"
      className="wb-balance"
      tabs={<span className="wb-label">Total balance</span>}
      tools={
        <Seg label="Period" value={range} onChange={setRange} options={(Object.keys(RANGES) as Range[]).map((r) => [r, r] as const)} />
      }
    >
      <div className="wb-balance__top">
        <div>
          <div className="wb-hero">
            {usd(total)} <small>USDC</small>
          </div>
          <div className="wb-balance__chg">
            <Signed v={chg}>
              {chg >= 0 ? '↑' : '↓'} {usd(Math.abs(chg))} ({pct(first ? chg / first : NaN)})
            </Signed>
            <span className="wb-dim">in {range}, prices move as they trade</span>
          </div>
        </div>
        <div className="wb-balance__keys">
          <button type="button" className="wb-btn wb-btn--prime" onClick={() => doAction('deposit', { kind: 'balance', account: 'spot' })}>
            Deposit
          </button>
          <button type="button" className="wb-btn" onClick={() => doAction('withdraw', { kind: 'balance', account: 'spot' })}>
            Withdraw
          </button>
          <button type="button" className="wb-btn" onClick={() => doAction('move', { kind: 'balance', account: 'spot' })}>
            Move
          </button>
          <button type="button" className="wb-btn" onClick={() => navigate('/trade/futures')}>
            Trade
          </button>
        </div>
      </div>
      <ValueLine points={line} />
    </Panel>
  );
}

function MoneySummary() {
  useLive();
  const a = account();
  const rows: [string, string, number, string][] = [
    ['balance:spot', 'Wallet · Spot cash and coins', a.spot + a.held, 'Withdrawable now'],
    ['balance:futures', 'Trading · Hyperliquid testnet', a.equity, `${usd(a.used)} locked as margin`],
  ];
  return (
    <Panel
      label="Money"
      className="wb-money"
      tabs={<span className="wb-label">Money</span>}
      tools={
        <button type="button" className="wb-ghost" onClick={() => navigate('/money')}>
          Open Money
        </button>
      }
    >
      <div className="wb-money__rows">
        {rows.map(([thing, name, v, sub]) => (
          <div key={thing} className="wb-money__row" data-thing={thing}>
            <div>
              <div>{name}</div>
              <div className="wb-dim">{sub}</div>
            </div>
            <div className="wb-num">{usd(v)}</div>
            <Dots thing={thing} />
          </div>
        ))}
        <div className="wb-money__row wb-money__row--off">
          <div>
            <div>Spending · card</div>
            <div className="wb-dim">Waits for the card partner</div>
          </div>
          <div className="wb-num wb-dim">—</div>
          <span />
        </div>
      </div>
      <div className="wb-money__next">
        <span className="wb-dot" aria-hidden="true" /> Next step: back up your wallet's recovery words.
        <button type="button" className="wb-ghost" onClick={() => navigate('/wallet')}>
          Do it
        </button>
      </div>
    </Panel>
  );
}

function HomePositions() {
  useLive();
  const ps = livePositions();
  return (
    <Panel
      label="Positions"
      className="wb-hpos"
      tabs={
        <span className="wb-label">
          Positions <span className="wb-count">{ps.length} open</span>
        </span>
      }
      tools={
        <button type="button" className="wb-ghost" onClick={() => navigate('/trade/futures')}>
          Open on the desk <Kbd>⌥2</Kbd>
        </button>
      }
      flush
    >
      <table className="wb-table">
        <thead>
          <tr>
            <th>Market</th>
            <th>Size</th>
            <th>Mark</th>
            <th>P&amp;L</th>
            <th>Liq.</th>
            <th aria-label="Actions" />
          </tr>
        </thead>
        <tbody>
          {ps.map((p) => (
            <tr key={p.symbol} data-thing={`position:${p.symbol}`} onClick={() => navigate(`/trade/futures?symbol=${p.symbol}`)}>
              <td>
                <span className="wb-mkt">
                  <CoinMark coin={p.coin} />
                  {p.coin}
                  <span className={`wb-sidetag wb-sidetag--${p.side}`}>
                    {p.side === 'long' ? 'Long' : 'Short'} {p.lev}×
                  </span>
                </span>
              </td>
              <td>{size(p.qty)}</td>
              <td>
                <Tick coin={p.coin}>{price(p.mark)}</Tick>
              </td>
              <td>
                <Signed v={p.pnl}>
                  {usd(p.pnl, true)} <small>({pct(p.pnlPct)})</small>
                </Signed>
              </td>
              <td className="wb-down-soft">{price(p.liq)}</td>
              <td className="wb-rowkeys" onClick={(e) => e.stopPropagation()}>
                <Dots thing={`position:${p.symbol}`} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <Balances />
    </Panel>
  );
}

function Balances() {
  const w = useLive();
  const a = account();
  const rows: [string, string, string, number, number][] = [
    ['balance:spot', 'USDC', 'Spot cash', num(w.cash.spot), num(w.cash.spot)],
    ['balance:futures', 'USDC', 'Futures, free to use', a.free, a.free],
    ...Object.entries(w.held).map(([coin, amount]): [string, string, string, number, number] => [
      `coin:${coin}`,
      coin,
      coinName(coin),
      num(amount),
      num(amount) * markOf(coin),
    ]),
  ];
  return (
    <table className="wb-table wb-table--sub">
      <thead>
        <tr>
          <th>Balances</th>
          <th>Amount</th>
          <th>Value USDC</th>
          <th aria-label="Actions" />
        </tr>
      </thead>
      <tbody>
        {rows.map(([thing, coin, name, amount, value]) => (
          <tr key={thing} data-thing={thing}>
            <td>
              <span className="wb-mkt">
                <CoinMark coin={coin} />
                {coin} <span className="wb-dim">{name}</span>
              </span>
            </td>
            <td>{size(amount)}</td>
            <td>{usd(value)}</td>
            <td className="wb-rowkeys">
              <Dots thing={thing} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Moving({ limit = 6 }: { limit?: number }) {
  useLive();
  const coins = [...getWorld().coins].sort((a, b) => Math.abs(changeOf(b.coin)) - Math.abs(changeOf(a.coin))).slice(0, limit);
  return (
    <Panel label="What's moving" className="wb-moving" tabs={<span className="wb-label">What's moving · 24h</span>} flush>
      {coins.map((c) => (
        <button key={c.coin} type="button" className="wb-wrow" data-thing={`coin:${c.coin}`} onClick={() => navigate(`/coin/${c.coin}`)}>
          <CoinMark coin={c.coin} />
          <span>
            {c.coin} <span className="wb-dim">{coinName(c.coin)}</span>
          </span>
          <Spark values={sparkOf(c.coin)} w={52} h={16} />
          <Tick coin={c.coin}>{price(markOf(c.coin))}</Tick>
          <Signed v={changeOf(c.coin)}>{pct(changeOf(c.coin))}</Signed>
        </button>
      ))}
    </Panel>
  );
}

type Fill = { fillId: string; symbol: string; side: string; price: string; amount: string; venueFee: string; filledAt: string };
function Activity({ coin, limit = 4 }: { coin?: string; limit?: number }) {
  const [rows, setRows] = useState<Fill[]>([]);
  useEffect(() => {
    void fetch('/api/v1/venue/fills')
      .then((r) => r.json())
      .then((j: { value?: Fill[] }) => setRows(j.value ?? []))
      .catch(() => {});
  }, []);
  const shown = rows.filter((f) => !coin || f.symbol.startsWith(`${coin}-`)).slice(0, limit);
  return (
    <Panel
      label="Recent activity"
      className="wb-activity"
      tabs={<span className="wb-label">{coin ? `Your ${coin} activity` : 'Recent activity'}</span>}
      flush
    >
      {shown.length === 0 && <p className="wb-empty">No activity in {coin ?? 'your accounts'} yet.</p>}
      {shown.map((f) => (
        <div key={f.fillId} className="wb-arow">
          <span>
            {f.side === 'buy' ? 'Bought' : 'Sold'} {size(num(f.amount))} {f.symbol.split('-')[0]}
          </span>
          <span className="wb-num">{price(num(f.price))}</span>
          <span className="wb-dim">Fee {usd(num(f.venueFee))}</span>
          <span className="wb-dim">{f.filledAt.slice(5, 10)}</span>
        </div>
      ))}
    </Panel>
  );
}

function KeptTile({ id, big }: { id: string; big: boolean }) {
  useLive();
  const t = thingOf(id);
  if (!t || !exists(t)) return null;
  let body = null;
  if (t.kind === 'coin') {
    const ch = changeOf(t.coin);
    body = (
      <>
        <div className="wb-kept__head">
          <CoinMark coin={t.coin} />
          <span>{coinName(t.coin)}</span>
          <span className="wb-dim">{t.coin}</span>
        </div>
        <div className="wb-kept__fig">
          <Tick coin={t.coin}>{price(markOf(t.coin))}</Tick>
          <Signed v={ch}>{pct(ch)}</Signed>
        </div>
        {big ? (
          <div className="wb-kept__chart">
            <Chart coin={t.coin} span="1D" mode="line" axis={false} quiet />
          </div>
        ) : (
          <Spark values={sparkOf(t.coin)} w={220} h={22} />
        )}
      </>
    );
  } else if (t.kind === 'position') {
    const p = livePositions().find((x) => x.symbol === t.symbol);
    if (!p) return null;
    body = (
      <>
        <div className="wb-kept__head">
          <CoinMark coin={p.coin} />
          <span>
            {p.coin} {p.side}
          </span>
          <span className="wb-dim">{p.lev}×</span>
        </div>
        <div className="wb-kept__fig">
          <Signed v={p.pnl}>{usd(p.pnl, true)}</Signed>
          <span className="wb-dim">{pct(p.pnlPct)} ROE</span>
        </div>
        <div className="wb-kept__sub wb-dim">
          {size(p.qty)} {p.coin} · liq. {price(p.liq)}
        </div>
      </>
    );
  } else if (t.kind === 'balance') {
    const a = account();
    const v = t.account === 'futures' ? a.equity : t.account === 'spot' ? a.spot : a.free + a.spot;
    body = (
      <>
        <div className="wb-kept__head">
          <span>{nameOf(t)}</span>
        </div>
        <div className="wb-kept__fig">
          <span>{usd(v)}</span>
          <span className="wb-dim">USDC</span>
        </div>
      </>
    );
  }
  return (
    <div
      className="wb-kept"
      data-thing={id}
      data-big={big || undefined}
      tabIndex={0}
      onDoubleClick={() =>
        navigate(
          t.kind === 'balance'
            ? '/money'
            : t.kind === 'position'
              ? `/trade/futures?symbol=${t.symbol}`
              : `/coin/${(t as { coin: string }).coin}`,
        )
      }
    >
      {body}
      <Dots thing={id} />
    </div>
  );
}

const SEEDED = 'intafaced.proto.b.seeded.v1';
function Kept() {
  const { pins } = useMine();
  const ready = useLive().ready;
  useEffect(() => {
    if (!ready) return;
    try {
      if (localStorage.getItem(SEEDED)) return;
      localStorage.setItem(SEEDED, '1');
    } catch {
      return;
    }
    if (getWorld().positions.length === 0) return;
    for (const id of ['coin:BTC', 'position:ETH-PERP', 'coin:SOL', 'balance:futures']) if (!pins.some((p) => p.thing === id)) pin.add(id);
    pin.resize('coin:BTC', 2);
  }, [pins, ready]);
  return (
    <Panel
      label="Kept"
      className="wb-keptp"
      tabs={<span className="wb-label">Kept · live</span>}
      tools={<span className="wb-dim">{pins.length}</span>}
    >
      <div className="wb-kept__list">
        {pins.map((p) => (
          <KeptTile key={p.thing} id={p.thing} big={p.size === 2} />
        ))}
        <button type="button" className="wb-kept wb-kept--add" onClick={() => openBox()}>
          <span>Keep anything here</span>
          <span className="wb-dim">
            <Kbd>⌘K</Kbd> find it, <Kbd>⌘K</Kbd> again, Pin to Home
          </span>
        </button>
      </div>
    </Panel>
  );
}

export function Home() {
  return (
    <div className="wb-home">
      <Balance />
      <MoneySummary />
      <Kept />
      <HomePositions />
      <div className="wb-stack">
        <Moving limit={5} />
        <Activity limit={3} />
      </div>
    </div>
  );
}

/* ───────────── Markets ───────────── */

type Row = { symbol: string; coin: string; kind: 'Perp' | 'Spot' };
const TABS = ['Favourites', 'All', 'Perps', 'Spot', 'Gainers', 'Losers'] as const;
type MTab = (typeof TABS)[number];

export function Markets() {
  useLive();
  const at = useLocation();
  const params = new URLSearchParams(at.split('?')[1] ?? '');
  const tab = (TABS.find((t) => t.toLowerCase() === params.get('tab')) ?? 'All') as MTab;
  const [q, setQ] = useState('');
  useMine();
  const all: Row[] = useMemo(
    () =>
      getWorld().coins.flatMap((c): Row[] => [
        ...(c.perp ? [{ symbol: c.perp, coin: c.coin, kind: 'Perp' as const }] : []),
        ...(c.spot ? [{ symbol: c.spot, coin: c.coin, kind: 'Spot' as const }] : []),
      ]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [getWorld().coins.length],
  );
  const counts = Object.fromEntries(TABS.map((t) => [t, filterRows(all, t, '').length])) as Record<MTab, number>;
  const rows = filterRows(all, tab, q);
  const [sel, setSel] = useState<string>('BTC-PERP');
  const chosen = all.find((r) => r.symbol === sel) ?? rows[0];
  const setTab = (t: MTab) => navigate(`/trade?tab=${t.toLowerCase()}`, true);
  return (
    <div className="wb-markets">
      <Panel
        label="Markets"
        className="wb-screener"
        tabs={
          <>
            {TABS.map((t) => (
              <Tab key={t} on={t === tab} onClick={() => setTab(t)} count={counts[t]}>
                {t}
              </Tab>
            ))}
          </>
        }
        tools={
          <input
            className="wb-search"
            placeholder="Filter markets"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && q) {
                e.stopPropagation();
                setQ('');
              }
            }}
            aria-label="Filter markets"
          />
        }
        flush
      >
        <table className="wb-table wb-table--markets">
          <thead>
            <tr>
              <th aria-label="Watch" />
              <th>Market</th>
              <th>Type</th>
              <th>Price</th>
              <th>24h</th>
              <th>24h high</th>
              <th>24h low</th>
              <th>Volume 24h</th>
              <th>Trend 24h</th>
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const l = liveOf(r.coin);
              const ch = changeOf(r.coin);
              const c = getWorld().coins.find((x) => x.coin === r.coin);
              return (
                <tr
                  key={r.symbol}
                  data-thing={`coin:${r.coin}`}
                  aria-selected={chosen?.symbol === r.symbol}
                  onMouseEnter={() => setSel(r.symbol)}
                  onClick={() => navigate(r.kind === 'Perp' ? `/trade/futures?symbol=${r.symbol}` : `/coin/${r.coin}`)}
                >
                  <td>
                    <button
                      type="button"
                      className="wb-star"
                      aria-pressed={isStarred(r.coin)}
                      aria-label={`Watch ${r.coin}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        doAction('watch', { kind: 'coin', coin: r.coin });
                      }}
                    >
                      {isStarred(r.coin) ? '★' : '☆'}
                    </button>
                  </td>
                  <td>
                    <span className="wb-mkt">
                      <CoinMark coin={r.coin} />
                      {r.symbol}
                      <span className="wb-dim">{coinName(r.coin)}</span>
                    </span>
                  </td>
                  <td className="wb-dim">{r.kind}</td>
                  <td>
                    <Tick coin={r.coin}>{price(markOf(r.coin))}</Tick>
                  </td>
                  <td>
                    <Signed v={ch}>{pct(ch)}</Signed>
                  </td>
                  <td>{price(l?.high ?? NaN)}</td>
                  <td>{price(l?.low ?? NaN)}</td>
                  <td>{compact(num(c?.volume))}</td>
                  <td>
                    <Spark values={sparkOf(r.coin)} />
                  </td>
                  <td className="wb-rowkeys" onClick={(e) => e.stopPropagation()}>
                    <button type="button" className="wb-mini" onClick={() => doAction('buy', { kind: 'coin', coin: r.coin })}>
                      Buy
                    </button>
                    {r.kind === 'Perp' && (
                      <button type="button" className="wb-mini" onClick={() => navigate(`/trade/futures?symbol=${r.symbol}`)}>
                        Pro Desk
                      </button>
                    )}
                    <Dots thing={`coin:${r.coin}`} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length === 0 && (
          <p className="wb-empty">
            No market matches.{' '}
            <button type="button" className="wb-ghost" onClick={() => setQ('')}>
              Clear
            </button>
          </p>
        )}
        <p className="wb-foot wb-dim">
          {all.length} markets on Hyperliquid testnet in this demo. Markets the beta doesn't offer are listed as “Not offered here”.
        </p>
      </Panel>
      {chosen && <MarketPreview row={chosen} />}
      <div className="wb-markets__side">
        {chosen && <Selected row={chosen} />}
        <Moving limit={5} />
        <Panel label="Verification" className="wb-verify" tabs={<span className="wb-label">Your level</span>}>
          <p>
            <span className="wb-pill wb-pill--ok">Verified to trade</span> Spot and futures on testnet.
          </p>
        </Panel>
      </div>
    </div>
  );
}

function filterRows(all: Row[], tab: MTab, q: string) {
  const s = q.trim().toLowerCase();
  let out = all.filter((r) => !s || r.symbol.toLowerCase().includes(s) || coinName(r.coin).toLowerCase().includes(s));
  if (tab === 'Favourites') out = out.filter((r) => isStarred(r.coin));
  if (tab === 'Perps') out = out.filter((r) => r.kind === 'Perp');
  if (tab === 'Spot') out = out.filter((r) => r.kind === 'Spot');
  if (tab === 'Gainers') out = out.filter((r) => changeOf(r.coin) > 0).sort((a, b) => changeOf(b.coin) - changeOf(a.coin));
  if (tab === 'Losers') out = out.filter((r) => changeOf(r.coin) < 0).sort((a, b) => changeOf(a.coin) - changeOf(b.coin));
  return out;
}

function Selected({ row }: { row: Row }) {
  useLive();
  const l = liveOf(row.coin);
  const c = getWorld().coins.find((x) => x.coin === row.coin);
  const p = livePositions().find((x) => x.coin === row.coin);
  const orders = getWorld().orders.filter((o) => o.coin === row.coin).length;
  return (
    <Panel
      label={`${row.symbol} at a glance`}
      className="wb-selected"
      tabs={<span className="wb-label">{row.symbol}</span>}
      tools={<Dots thing={`coin:${row.coin}`} />}
    >
      <dl className="wb-kv">
        <div>
          <dt>Price</dt>
          <dd>
            <Tick coin={row.coin}>{price(markOf(row.coin))}</Tick>
          </dd>
        </div>
        <div>
          <dt>24h</dt>
          <dd>
            <Signed v={changeOf(row.coin)}>{pct(changeOf(row.coin))}</Signed>
          </dd>
        </div>
        <div>
          <dt>24h range</dt>
          <dd>
            {price(l?.low ?? NaN)} – {price(l?.high ?? NaN)}
          </dd>
        </div>
        <div>
          <dt>Volume 24h</dt>
          <dd>{compact(num(c?.volume))} USDC</dd>
        </div>
        <div>
          <dt>Your position</dt>
          <dd>{p ? <Signed v={p.pnl}>{`${p.side === 'long' ? 'Long' : 'Short'} ${size(p.qty)}, ${usd(p.pnl, true)}`}</Signed> : 'None'}</dd>
        </div>
        <div>
          <dt>Open orders</dt>
          <dd>{orders}</dd>
        </div>
      </dl>
      <div className="wb-trade__keys">
        <button type="button" className="wb-btn wb-btn--long" onClick={() => doAction('buy', { kind: 'coin', coin: row.coin })}>
          Buy {row.coin}
        </button>
        {row.kind === 'Perp' ? (
          <button type="button" className="wb-btn" onClick={() => navigate(`/trade/futures?symbol=${row.symbol}`)}>
            Pro Desk
          </button>
        ) : (
          <button type="button" className="wb-btn" onClick={() => navigate(`/coin/${row.coin}`)}>
            Open {row.coin}
          </button>
        )}
      </div>
    </Panel>
  );
}

function MarketPreview({ row }: { row: Row }) {
  useLive();
  const [span, setSpan] = useState<Span>('1W');
  const ch = changeOf(row.coin);
  return (
    <Panel
      label={`${row.symbol} preview`}
      className="wb-preview"
      tabs={
        <span className="wb-mkt">
          <CoinMark coin={row.coin} />
          <strong>{row.symbol}</strong>
          <Tick coin={row.coin}>{price(markOf(row.coin))}</Tick>
          <Signed v={ch}>{pct(ch)}</Signed>
        </span>
      }
      tools={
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
      }
      flush
    >
      <Chart coin={row.coin} span={span} mode="line" />
    </Panel>
  );
}

/* ───────────── A coin's page ───────────── */

export function CoinPage({ coin }: { coin: string }) {
  useLive();
  const [span, setSpan] = useState<Span>('1W');
  const c = getWorld().coins.find((x) => x.coin === coin);
  if (!c) return <p className="wb-empty">{coin} isn't a market in this demo.</p>;
  const l = liveOf(coin);
  const ch = changeOf(coin);
  const p = livePositions().find((x) => x.coin === coin);
  const orders = getWorld().orders.filter((o) => o.coin === coin);
  const held = num(getWorld().held[coin]);
  return (
    <div className="wb-coinpage">
      <Panel
        label={`${coinName(coin)} chart`}
        className="wb-coinpage__chart"
        tabs={
          <div className="wb-coinhead" data-thing={`coin:${coin}`}>
            <CoinMark coin={coin} />
            <span className="wb-coinhead__name">{coinName(coin)}</span>
            <span className="wb-dim">{coin} · USDC</span>
            <span className="wb-coinhead__price">
              <Tick coin={coin}>{price(markOf(coin))}</Tick>
            </span>
            <Signed v={ch}>{pct(ch)} today</Signed>
          </div>
        }
        tools={
          <>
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
            <Dots thing={`coin:${coin}`} />
          </>
        }
        flush
      >
        <Chart
          coin={coin}
          span={span}
          mode="line"
          levels={p ? [{ price: p.entry, label: `Your entry ${price(p.entry)}`, tone: 'entry' }] : []}
        />
        <dl className="wb-coinstats">
          <div>
            <dt>24h high</dt>
            <dd>{price(l?.high ?? NaN)}</dd>
          </div>
          <div>
            <dt>24h low</dt>
            <dd>{price(l?.low ?? NaN)}</dd>
          </div>
          <div>
            <dt>24h volume</dt>
            <dd>{compact(num(c.volume))} USDC</dd>
          </div>
          <div>
            <dt>Markets</dt>
            <dd>{[c.perp, c.spot].filter(Boolean).join(', ')}</dd>
          </div>
          <div>
            <dt>Last price</dt>
            <dd>read just now</dd>
          </div>
        </dl>
      </Panel>
      <div className="wb-coinpage__side">
        <Panel label="Trade" className="wb-trade" tabs={<span className="wb-label">Trade {coin}</span>}>
          <div className="wb-trade__keys">
            <button type="button" className="wb-btn wb-btn--long" onClick={() => doAction('buy', { kind: 'coin', coin })}>
              Buy {coin}
            </button>
            <button
              type="button"
              className="wb-btn wb-btn--short"
              disabled={!(held > 0)}
              title={held > 0 ? undefined : `You don't hold ${coin} in Spot`}
              onClick={() => doAction('sell', { kind: 'coin', coin })}
            >
              Sell
            </button>
          </div>
          {c.perp && (
            <button type="button" className="wb-btn wb-btn--wide" onClick={() => navigate(`/trade/futures?symbol=${c.perp}`)}>
              Long or short on the Pro Desk <Kbd>⌥2</Kbd>
            </button>
          )}
          <p className="wb-dim wb-small">{held > 0 ? `You hold ${size(held, coin)} in Spot.` : `You don't hold ${coin} in Spot.`}</p>
        </Panel>
        <Panel
          label="Your position"
          className="wb-yours"
          tabs={<span className="wb-label">Your position</span>}
          tools={p && <Dots thing={`position:${p.symbol}`} />}
        >
          {p ? (
            <div data-thing={`position:${p.symbol}`}>
              <div className="wb-yours__fig">
                <Signed v={p.pnl}>{usd(p.pnl, true)}</Signed>
                <span className="wb-dim">{pct(p.pnlPct)} ROE</span>
              </div>
              <dl className="wb-kv">
                <div>
                  <dt>Side</dt>
                  <dd>
                    {p.side === 'long' ? 'Long' : 'Short'} {p.lev}×
                  </dd>
                </div>
                <div>
                  <dt>Size</dt>
                  <dd>{size(p.qty, coin)}</dd>
                </div>
                <div>
                  <dt>Average price</dt>
                  <dd>{price(p.entry)}</dd>
                </div>
                <div>
                  <dt>Value</dt>
                  <dd>{usd(p.value)}</dd>
                </div>
                <div>
                  <dt>Liquidation</dt>
                  <dd className="wb-down-soft">{price(p.liq)}</dd>
                </div>
                <div>
                  <dt>Margin</dt>
                  <dd>{usd(p.marginNum)}</dd>
                </div>
              </dl>
              <div className="wb-trade__keys">
                <button type="button" className="wb-btn" onClick={() => doAction('close-half', { kind: 'position', symbol: p.symbol })}>
                  Close half
                </button>
                <button type="button" className="wb-btn" onClick={() => doAction('protect', { kind: 'position', symbol: p.symbol })}>
                  Protect
                </button>
              </div>
            </div>
          ) : (
            <p className="wb-dim">You have no {coin} position.</p>
          )}
          {orders.length > 0 && (
            <div className="wb-yours__orders">
              {orders.map((o) => (
                <div key={o.id} className="wb-arow" data-thing={`order:${o.id}`}>
                  <span className={o.side === 'buy' ? 'wb-up' : 'wb-down'}>{o.side === 'buy' ? 'Buy' : 'Sell'}</span>
                  <span>{size(num(o.amount), coin)}</span>
                  <span className="wb-num">@ {price(num(o.price))}</span>
                  <Dots thing={`order:${o.id}`} />
                </div>
              ))}
            </div>
          )}
        </Panel>
        <Activity coin={coin} limit={3} />
        <Panel label="About" className="wb-about" tabs={<span className="wb-label">About {coinName(coin)}</span>}>
          <p className="wb-small">
            {coin === 'BTC'
              ? 'The first cryptocurrency, with a fixed supply of 21 million. Traded here as a perpetual future against USDC.'
              : `${coinName(coin)} traded as a perpetual future against USDC on Hyperliquid testnet.`}
          </p>
        </Panel>
      </div>
    </div>
  );
}
