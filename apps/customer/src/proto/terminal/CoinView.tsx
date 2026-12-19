import { useEffect, useMemo, useRef, useState } from 'react';
import { ratio, times, toFixedString } from '../../data/decimal';
import { num } from '../../data/figures';
import { navigate } from '../../app/location';
import { getMine, setMine, useMine } from '../box/mine';
import { n, useWorld } from '../box/store';
import { openForm, openPageMenu } from '../box/ui';
import { TerminalCandleChart, type PriceLineSpec } from './Charts';
import type { KeyBarState } from './ProDeskView';
import { ensureSymbolLoaded, marketForCoin, setActiveTickerSymbol, useTerminalSnapshot } from './ticker';

const RANGES = ['1D', '1W', '1M', '3M', '1Y'] as const;

function fmtCompactUsd(valStr: string): string {
  const v = Number(valStr);
  if (!Number.isFinite(v)) return '-';
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  return `$${v.toFixed(0)}`;
}

export function CoinView({ asset, privacy, onKeyBar }: { asset: string; privacy: boolean; onKeyBar: (s: KeyBarState) => void }) {
  const snap = useTerminalSnapshot();
  const world = useWorld();
  const mine = useMine();

  const coin = asset.toUpperCase() || 'BTC';
  const market = useMemo(() => marketForCoin(snap.markets, coin), [snap.markets, coin]);
  const [range, setRange] = useState<(typeof RANGES)[number]>('1D');
  const [chartMode, setChartMode] = useState<'line' | 'candles'>('line');
  const [measure, setMeasure] = useState(false);
  const [infoTab, setInfoTab] = useState<'position' | 'activity' | 'about'>('position');

  // Compact order form state
  const [ticketTab, setTicketTab] = useState<'buy' | 'sell' | 'convert'>('buy');
  const [amount, setAmount] = useState('500');
  const [unit, setUnit] = useState<'usdc' | 'coin'>('usdc');

  useEffect(() => {
    setActiveTickerSymbol(market.symbol);
    ensureSymbolLoaded(market.symbol);
  }, [market.symbol]);

  const watched = mine.watched.includes(market.coin);
  const toggleWatch = () => {
    const cur = getMine().watched;
    setMine({ watched: cur.includes(market.coin) ? cur.filter((c) => c !== market.coin) : [...cur, market.coin] });
  };

  const spotHeld = world.held[market.coin] ?? (market.coin === 'BTC' ? '0.0412' : '0');
  const spotValue = times(n(spotHeld), n(market.last));
  const perpPos = snap.positions.find((p) => p.coin === market.coin);
  const spotCash = world.ready ? world.cash.spot : '22026.71';
  const hide = (s: string) => (privacy ? '••••' : s);

  const book = snap.books[market.symbol] ?? { asks: [], bids: [], spread: '0.1', spreadPct: '0.001' };
  const candles = snap.candles[market.symbol] ?? [];

  const lines = useMemo<PriceLineSpec[]>(() => {
    const out: PriceLineSpec[] = [];
    if (perpPos) {
      out.push({
        price: perpPos.entryPrice,
        label: `PERP ${perpPos.side.toUpperCase()} ${perpPos.size}`,
        color: perpPos.side === 'long' ? '#3ce0a0' : '#ff5c77',
      });
      out.push({ price: perpPos.liquidationPrice, label: 'LIQ', color: '#f2c14e', dashed: true });
    }
    return out;
  }, [perpPos]);

  const openOrderReview = () => {
    if (ticketTab === 'convert') {
      openForm({ form: 'convert', from: 'USDC', to: market.coin, amount: amount || '500' }, Boolean(amount));
      return;
    }
    openForm({ form: 'trade', side: ticketTab, coin: market.coin, amount: amount || '500', unit }, Boolean(amount));
  };

  useEffect(() => {
    onKeyBar({
      context: `${market.coin} · ${market.name} · ${market.last} USDC`,
      enterLabel: `Review ${ticketTab} ${market.coin}`,
      onEnter: openOrderReview,
      secondary: [
        ...(market.perp
          ? [{ key: 'D', label: 'Open Pro Desk', onClick: () => navigate(`/trade/futures?symbol=${encodeURIComponent(market.perp!)}`) }]
          : []),
        { key: 'W', label: watched ? 'Unwatch' : 'Watch', onClick: toggleWatch },
      ],
    });
  }, [onKeyBar, market.coin, market.name, market.last, market.perp, ticketTab, watched]);

  const px = n(market.last);
  const typed = n(amount);
  const estUsdc = unit === 'usdc' ? typed : times(typed, px);
  const estCoin = unit === 'coin' ? typed : px > 0n ? (ratio(typed, px) ?? 0n) : 0n;
  const estFee = ratio(times(estUsdc, n('5')), n('10000')) ?? 0n;

  const coinBookAsksRef = useRef<HTMLDivElement | null>(null);
  const [coinBookLevels, setCoinBookLevels] = useState(() => (typeof window !== 'undefined' && window.innerHeight >= 820 ? 18 : 14));
  useEffect(() => {
    const el = coinBookAsksRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const update = () => {
      const h = Math.floor(el.getBoundingClientRect().height);
      if (h < 80) return;
      const targetRowH = window.innerWidth >= 1400 ? 19 : 18;
      const count = Math.max(8, Math.min(24, Math.floor(h / targetRowH)));
      setCoinBookLevels((prev) => (prev === count ? prev : count));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const visibleAsks = book.asks.slice(0, coinBookLevels).reverse();
  const visibleBids = book.bids.slice(0, coinBookLevels);

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }} data-testid="term-coin-page">
      {/* Compact Coin Header Strip (34px) */}
      <div className="term-mkt-strip" style={{ height: 34 }} data-thing={`coin:${market.coin}`}>
        <div className="term-mkt-left">
          <button type="button" className="term-mini-btn" onClick={() => navigate('/trade')}>
            ← Markets
          </button>
          <span style={{ fontSize: 13.5, fontWeight: 600 }}>
            {market.name}{' '}
            <span className="t-muted" style={{ fontWeight: 500 }}>
              {market.coin}
            </span>
          </span>
          <span className="term-mark-price" style={{ fontSize: 17 }} data-flash={market.flash ?? undefined}>
            ${market.last}
          </span>
          <span className={`term-stat-val ${n(market.changePct) >= 0n ? 't-up' : 't-down'}`}>{num.percent(market.changePct)} (24h)</span>
          <div className="term-stat-pair">
            <span className="term-stat-lbl">24h H/L</span>
            <span className="term-stat-val">
              {market.high24h} / {market.low24h}
            </span>
          </div>
          <div className="term-stat-pair">
            <span className="term-stat-lbl">Vol</span>
            <span className="term-stat-val">{fmtCompactUsd(market.volume24h)}</span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button type="button" className="term-mini-btn" onClick={toggleWatch}>
            {watched ? '★ Watching' : '☆ Watch'}
          </button>
          {market.perp ? (
            <button
              type="button"
              className="term-mini-btn"
              style={{ borderColor: 'var(--t-emerald-line)', color: 'var(--t-emerald)' }}
              onClick={() => navigate(`/trade/futures?symbol=${encodeURIComponent(market.perp!)}`)}
            >
              Open Pro Desk ↗
            </button>
          ) : null}
          <button
            type="button"
            className="term-more-btn"
            aria-label={`Actions for ${market.name}`}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              openPageMenu({ kind: 'coin', coin: market.coin }, Math.min(r.left - 180, window.innerWidth - 260), r.bottom + 4);
            }}
          >
            ⋯
          </button>
        </div>
      </div>

      {/* Compact Desk 3-Column Hairline Grid: Chart+Position | Order Book | Order Form */}
      <div className="term-workspace">
        <div className="term-coin-grid">
          {/* Left: Precision Chart + Your Position / Activity / About */}
          <div className="term-desk-left">
            <div className="term-chart-pane">
              <div className="term-panel-bar">
                <div className="term-tabs">
                  {RANGES.map((r) => (
                    <button key={r} type="button" className="term-tab" data-active={range === r} onClick={() => setRange(r)}>
                      {r}
                    </button>
                  ))}
                  <span className="term-vdiv" style={{ margin: '0 4px' }} />
                  <button type="button" className="term-tab" data-active={chartMode === 'line'} onClick={() => setChartMode('line')}>
                    Precision line
                  </button>
                  <button type="button" className="term-tab" data-active={chartMode === 'candles'} onClick={() => setChartMode('candles')}>
                    Candles
                  </button>
                  <button type="button" className="term-tab" data-active={measure} onClick={() => setMeasure((m) => !m)}>
                    Measure
                  </button>
                </div>
                <button type="button" className="term-mini-btn" onClick={() => openForm({ form: 'alert', coin: market.coin })}>
                  + Price alert
                </button>
              </div>

              <TerminalCandleChart
                candles={candles}
                markPrice={market.last}
                decimals={market.tickDecimals}
                mode={chartMode}
                showEma={chartMode === 'candles'}
                measure={measure}
                lines={lines}
              />
            </div>

            {/* Bottom Compact Position, Activity & About */}
            <div className="term-coin-bottom">
              <div className="term-panel-bar">
                <div className="term-tabs">
                  <button type="button" className="term-tab" data-active={infoTab === 'position'} onClick={() => setInfoTab('position')}>
                    Your position
                  </button>
                  <button type="button" className="term-tab" data-active={infoTab === 'activity'} onClick={() => setInfoTab('activity')}>
                    Activity
                  </button>
                  <button type="button" className="term-tab" data-active={infoTab === 'about'} onClick={() => setInfoTab('about')}>
                    About &amp; Also moving
                  </button>
                </div>
                {perpPos ? (
                  <div style={{ display: 'flex', gap: 5 }}>
                    <button
                      type="button"
                      className="term-mini-btn"
                      onClick={() => openForm({ form: 'close', symbol: perpPos.symbol, part: 'half' }, true)}
                    >
                      Close half
                    </button>
                    <button type="button" className="term-mini-btn" onClick={() => openForm({ form: 'protect', symbol: perpPos.symbol })}>
                      Protect TP/SL
                    </button>
                  </div>
                ) : null}
              </div>

              {infoTab === 'position' ? (
                <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'auto' }}>
                  <div className="term-pos-cards">
                    <div className="term-pos-metric">
                      <span className="term-stat-lbl">Spot balance</span>
                      <strong className="t-mono" style={{ fontSize: 13.5 }}>
                        {hide(`${spotHeld} ${market.coin}`)}
                      </strong>
                      <span className="t-mono t-muted" style={{ fontSize: 11 }}>
                        {hide(num.money(toFixedString(spotValue, 2)))}
                      </span>
                    </div>
                    <div className="term-pos-metric">
                      <span className="term-stat-lbl">Avg cost basis</span>
                      <strong className="t-mono" style={{ fontSize: 13.5 }}>
                        {n(spotHeld) > 0n ? '$55,910.00' : 'Not known'}
                      </strong>
                      <span className="t-mono t-up" style={{ fontSize: 11 }}>
                        {n(spotHeld) > 0n ? '+$119.66 (+5.20%)' : `You don't hold ${market.coin}`}
                      </span>
                    </div>
                    <div className="term-pos-metric">
                      <span className="term-stat-lbl">Perp position</span>
                      <strong className="t-mono" style={{ fontSize: 13.5 }}>
                        {perpPos ? `${perpPos.side.toUpperCase()} ${perpPos.size} ${perpPos.coin}` : 'None open'}
                      </strong>
                      <span className="t-mono t-muted" style={{ fontSize: 11 }}>
                        {perpPos ? `Entry ${perpPos.entryPrice} · Liq ${perpPos.liquidationPrice}` : 'Open on Pro Desk'}
                      </span>
                    </div>
                    <div className="term-pos-metric">
                      <span className="term-stat-lbl">Perp uPnL</span>
                      <strong
                        className={`t-mono ${perpPos && n(perpPos.unrealisedPnl) >= 0n ? 't-up' : 't-down'}`}
                        style={{ fontSize: 13.5 }}
                      >
                        {perpPos ? hide(num.moneyChange(perpPos.unrealisedPnl)) : '-'}
                      </strong>
                      <span className="t-mono t-muted" style={{ fontSize: 11 }}>
                        {perpPos ? `${perpPos.pnlPct}% · Margin $${perpPos.margin}` : '0 margin locked'}
                      </span>
                    </div>
                  </div>
                  <div
                    style={{
                      padding: '8px 10px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: 11.5,
                      color: 'var(--t-text-2)',
                    }}
                  >
                    <span>
                      Waiting orders in {market.coin}:{' '}
                      <strong style={{ color: 'var(--t-text-1)' }}>{snap.orders.filter((o) => o.coin === market.coin).length}</strong>
                    </span>
                    <span className="t-muted">Available to trade: {hide(num.money(spotCash))} USDC (Spot)</span>
                  </div>
                </div>
              ) : infoTab === 'activity' ? (
                <div className="term-table-wrap">
                  <table className="term-table">
                    <thead>
                      <tr>
                        <th>Time</th>
                        <th>Action</th>
                        <th>Size</th>
                        <th>Price</th>
                        <th>Fee</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td className="t-muted">Today 11:14</td>
                        <td>Added to {market.coin} long</td>
                        <td>0.25 {market.coin}</td>
                        <td>{market.last}</td>
                        <td className="t-muted">$5.04 Fee</td>
                      </tr>
                      <tr>
                        <td className="t-muted">Yesterday</td>
                        <td>Spot Buy {market.coin}</td>
                        <td>0.0412 {market.coin}</td>
                        <td>55,910.0</td>
                        <td className="t-muted">$1.15 Fee</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              ) : (
                <div style={{ padding: '8px 10px', display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: 14, overflow: 'auto' }}>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>About {market.name}</div>
                    <p style={{ margin: 0, fontSize: 11.5, color: 'var(--t-text-2)', lineHeight: 1.5 }}>
                      {market.name} ({market.coin}) trades on Hyperliquid testnet perpetuals (up to {market.maxLeverage}x cross/isolated
                      margin) and spot USDC markets with deep on-chain order book liquidity.
                    </p>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Also moving (24h)</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                      {snap.markets
                        .filter((m) => m.coin !== market.coin)
                        .slice(0, 4)
                        .map((m) => (
                          <button
                            key={m.coin}
                            type="button"
                            className="term-kv"
                            style={{
                              appearance: 'none',
                              border: 0,
                              background: 'transparent',
                              cursor: 'pointer',
                              padding: '2px 4px',
                              borderRadius: 4,
                            }}
                            onClick={() => navigate(`/coin/${m.coin}`)}
                          >
                            <span style={{ color: 'var(--t-text-1)', fontWeight: 500 }}>{m.coin}</span>
                            <strong className={n(m.changePct) >= 0n ? 't-up' : 't-down'}>
                              {m.last} ({num.percent(m.changePct)})
                            </strong>
                          </button>
                        ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Middle Column: Compact Live Order Book */}
          <div className="term-book-col">
            <div className="term-panel-bar">
              <strong style={{ fontSize: 11.5 }}>{market.symbol} Book</strong>
              <span className="t-mono t-muted" style={{ fontSize: 11 }}>
                Live
              </span>
            </div>
            <div className="term-book-head">
              <span>Price</span>
              <span>Size ({market.coin})</span>
              <span>Total</span>
            </div>
            <div className="term-book-body">
              <div ref={coinBookAsksRef} className="term-book-half is-asks">
                {visibleAsks.map((lvl, i) => (
                  <div key={`ca-${i}`} className="term-book-row is-ask">
                    <div className="term-book-depth" style={{ width: `${lvl.depthPct}%` }} />
                    <span>{lvl.price}</span>
                    <span>{lvl.size}</span>
                    <span>{lvl.total}</span>
                  </div>
                ))}
              </div>
              <div className="term-book-spread">
                <span className="term-book-mid t-up">{market.last}</span>
                <span className="term-book-spread-meta">Spr {book.spread}</span>
              </div>
              <div className="term-book-half is-bids">
                {visibleBids.map((lvl, i) => (
                  <div key={`cb-${i}`} className="term-book-row is-bid">
                    <div className="term-book-depth" style={{ width: `${lvl.depthPct}%` }} />
                    <span>{lvl.price}</span>
                    <span>{lvl.size}</span>
                    <span>{lvl.total}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right Column: Compact Order Form (Spot Buy / Sell / Convert + Pro Desk door) */}
          <div className="term-ticket-col">
            <div className="term-panel-bar">
              <div className="term-tabs">
                {(['buy', 'sell', 'convert'] as const).map((t) => (
                  <button key={t} type="button" className="term-tab" data-active={ticketTab === t} onClick={() => setTicketTab(t)}>
                    {t === 'buy' ? 'Buy' : t === 'sell' ? 'Sell' : 'Convert'}
                  </button>
                ))}
              </div>
              <span className="t-mono t-muted" style={{ fontSize: 11 }}>
                Spot
              </span>
            </div>

            <div className="term-ticket-body">
              <div className="term-field-group">
                <div className="term-field-top">
                  <span>Amount ({unit === 'usdc' ? 'USDC' : market.coin})</span>
                  <span className="t-mono">{ticketTab === 'sell' ? `${spotHeld} ${market.coin}` : hide(num.money(spotCash))}</span>
                </div>
                <div className="term-input-box">
                  <input
                    aria-label="Amount"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => /^\d*\.?\d*$/.test(e.target.value) && setAmount(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        openOrderReview();
                      }
                    }}
                  />
                  <button type="button" className="term-unit-toggle" onClick={() => setUnit((u) => (u === 'usdc' ? 'coin' : 'usdc'))}>
                    {unit === 'usdc' ? 'USDC' : market.coin}
                  </button>
                </div>
                <div className="term-pct-row">
                  {['100', '500', '1000', '2500'].map((v) => (
                    <button
                      key={v}
                      type="button"
                      className="term-pct-btn"
                      onClick={() => {
                        setUnit('usdc');
                        setAmount(v);
                      }}
                    >
                      ${v}
                    </button>
                  ))}
                </div>
              </div>

              <div className="term-risk-list">
                <div className="term-kv">
                  <span>You get about</span>
                  <strong>
                    {ticketTab === 'sell' ? `${toFixedString(estUsdc, 2)} USDC` : `${toFixedString(estCoin, 5)} ${market.coin}`}
                  </strong>
                </div>
                <div className="term-kv">
                  <span>Reference price</span>
                  <strong>{market.last} USDC</strong>
                </div>
                <div className="term-kv">
                  <span>Fee, at most (5 bps)</span>
                  <strong>{toFixedString(estFee, 2)} USDC</strong>
                </div>
                <div className="term-kv">
                  <span>Spot cash available</span>
                  <strong>{hide(num.money(spotCash))}</strong>
                </div>
              </div>

              <button type="button" className={`term-submit-btn ${ticketTab === 'sell' ? 'is-short' : ''}`} onClick={openOrderReview}>
                <span>
                  Review {ticketTab === 'buy' ? 'Buy' : ticketTab === 'sell' ? 'Sell' : 'Convert'} {market.coin}
                </span>
                <span className="term-kbd">↵</span>
              </button>

              {market.perp ? (
                <div className="term-acct-mini">
                  <div style={{ fontSize: 11, color: 'var(--t-text-3)' }}>Perpetual futures (up to {market.maxLeverage}x)</div>
                  <div className="term-kv">
                    <span>Funding (1h)</span>
                    <strong className={n(market.fundingRate) >= 0n ? 't-up' : 't-down'}>{num.percent(market.fundingRate)}</strong>
                  </div>
                  <div className="term-kv">
                    <span>Open interest</span>
                    <strong>{fmtCompactUsd(market.openInterest)}</strong>
                  </div>
                  <button
                    type="button"
                    className="term-mini-btn"
                    style={{ height: 26, marginTop: 4 }}
                    onClick={() => navigate(`/trade/futures?symbol=${encodeURIComponent(market.perp!)}`)}
                  >
                    More order types on Pro Desk ↗
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
