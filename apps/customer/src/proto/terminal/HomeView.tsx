import { useEffect, useMemo, useState } from 'react';
import { add, toFixedString } from '../../data/decimal';
import { num } from '../../data/figures';
import { navigate } from '../../app/location';
import { useMine } from '../box/mine';
import { n, useWorld } from '../box/store';
import { openForm, openPageMenu, say } from '../box/ui';
import { planOf } from '../box/plan';
import { DailyPnlChart, EquityLineChart } from './Charts';
import type { KeyBarState } from './ProDeskView';
import { cancelTerminalOrder, useTerminalSnapshot } from './ticker';

const PERIODS = ['1D', '1W', '1M', '3M', 'All'] as const;

export function HomeView({
  mode = 'home',
  privacy,
  onKeyBar,
}: {
  mode?: 'home' | 'money';
  privacy: boolean;
  onKeyBar: (s: KeyBarState) => void;
}) {
  const snap = useTerminalSnapshot();
  const world = useWorld();
  const mine = useMine();
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>('1D');
  const [leftTab, setLeftTab] = useState<'positions' | 'balances' | 'pinned'>(mode === 'money' ? 'balances' : 'positions');

  const openFlattenReview = () => {
    try {
      const fp = planOf({ form: 'flatten' } as never);
      if (fp && /flatten/i.test(fp.title)) {
        openForm({ form: 'flatten' } as never, true);
        return;
      }
    } catch {}
    const target = world.positions[0];
    if (target) openForm({ form: 'close', symbol: target.symbol, part: 'all' }, true);
    else say('No open position to close');
  };

  const spotCash = world.ready ? world.cash.spot : '12484.40';
  const futuresFree = world.ready ? world.cash.futures : '22953.00';
  const totalMarginUsed = useMemo(() => snap.positions.reduce((acc, p) => add(acc, n(p.margin)), 0n), [snap.positions]);
  const totalUpnl = useMemo(() => snap.positions.reduce((acc, p) => add(acc, n(p.unrealisedPnl)), 0n), [snap.positions]);
  const perpEquity = add(add(n(futuresFree), totalMarginUsed), totalUpnl);
  const walletUsd = n('4905.74');
  const spendingUsd = n('10.00');
  const totalEquity = add(add(add(n(spotCash), perpEquity), walletUsd), spendingUsd);
  const spendableNow = add(n(spotCash), n(futuresFree));
  const marginRatioPct = perpEquity > 0n ? Number((totalMarginUsed * 1000n) / perpEquity) / 10 : 0;

  const longNotional = snap.positions.filter((p) => p.side === 'long').reduce((acc, p) => add(acc, n(p.notional)), 0n);
  const shortNotional = snap.positions.filter((p) => p.side === 'short').reduce((acc, p) => add(acc, n(p.notional)), 0n);

  const hide = (s: string) => (privacy ? '••••' : s);

  useEffect(() => {
    onKeyBar({
      context:
        mode === 'money'
          ? `Money · Total ${hide(num.money(toFixedString(totalEquity, 2)))} · Spendable ${hide(num.money(toFixedString(spendableNow, 2)))}`
          : `Risk Overview · ${snap.positions.length} open positions · ${snap.orders.length} orders · Margin ${marginRatioPct.toFixed(1)}%`,
      enterLabel: 'Open Pro Desk',
      onEnter: () => navigate('/trade/futures'),
      secondary: [
        { key: 'F', label: 'Flatten review', onClick: openFlattenReview },
        { key: 'D', label: 'Deposit', onClick: () => openForm({ form: 'deposit', method: 'bank' }) },
      ],
    });
  }, [onKeyBar, mode, snap.positions.length, snap.orders.length, marginRatioPct, privacy, totalEquity, spendableNow]);

  const net14d = useMemo(() => snap.dailyPnl.reduce((acc, d) => add(acc, n(d.pnl)), 0n), [snap.dailyPnl]);
  const winDays = snap.dailyPnl.filter((d) => n(d.pnl) > 0n).length;

  return (
    <div className="term-home" data-testid={mode === 'money' ? 'term-money-page' : 'term-home-page'}>
      {/* Top Risk & Money Summary Strip (76px — risk overview, not a giant 64px hero!) */}
      <div className="term-risk-strip">
        <div className="term-risk-cell" data-thing="balance:cash">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="term-stat-lbl">{mode === 'money' ? 'Total Money & Equity' : 'Total Account Equity'}</span>
            <span className="t-mono t-up" style={{ fontSize: 11 }}>
              +1.50% (+$655.31)
            </span>
          </div>
          <div className="term-risk-num">{hide(num.money(toFixedString(totalEquity, 2)))}</div>
          <div style={{ display: 'flex', gap: 4 }}>
            <button type="button" className="term-mini-btn" onClick={() => openForm({ form: 'deposit', method: 'bank' })}>
              Deposit
            </button>
            <button type="button" className="term-mini-btn" onClick={() => openForm({ form: 'withdraw', method: 'bank' })}>
              Withdraw
            </button>
            <button type="button" className="term-mini-btn" onClick={() => openForm({ form: 'move', from: 'spot' })}>
              Move
            </button>
            <button
              type="button"
              className="term-mini-btn"
              onClick={() => say('Pay yourself', 'Realised P&L transfer: $84.12 available to schedule')}
            >
              Pay self
            </button>
          </div>
        </div>

        <div className="term-risk-cell" data-thing="balance:futures">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="term-stat-lbl">Margin Health (Cross)</span>
            <span className={`t-mono ${marginRatioPct > 50 ? 't-warn' : 't-up'}`} style={{ fontSize: 11, fontWeight: 600 }}>
              {marginRatioPct.toFixed(1)}% used
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div className="term-health-bar" style={{ flex: 1, height: 6 }}>
              <div className="term-health-fill" style={{ width: `${Math.min(100, marginRatioPct * 2)}%` }} />
            </div>
            <span className="t-mono" style={{ fontSize: 11 }}>
              Safe
            </span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--t-text-2)' }}>
            <span>
              Free{' '}
              <strong className="t-mono" style={{ color: 'var(--t-text-1)' }}>
                {hide(num.money(futuresFree))}
              </strong>
            </span>
            <span>
              Locked{' '}
              <strong className="t-mono" style={{ color: 'var(--t-text-1)' }}>
                {hide(num.money(toFixedString(totalMarginUsed, 2)))}
              </strong>
            </span>
          </div>
        </div>

        <div className="term-risk-cell" data-thing="balance:spot">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="term-stat-lbl">Money Summary · Where It&apos;s Held</span>
            <span className="t-mono t-muted" style={{ fontSize: 11 }}>
              Spendable {hide(num.money(toFixedString(spendableNow, 2)))}
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '2px 10px', fontSize: 11.5 }}>
            <div className="term-kv">
              <span>Trading (Perps)</span>
              <strong>{hide(num.money(toFixedString(perpEquity, 2)))}</strong>
            </div>
            <div className="term-kv">
              <span>Spot Cash</span>
              <strong>{hide(num.money(spotCash))}</strong>
            </div>
            <div className="term-kv">
              <span>Self-custody Wallet</span>
              <strong>{hide('$4,905.74')}</strong>
            </div>
            <div className="term-kv">
              <span>Spending (Partner)</span>
              <strong>{hide('$10.00')}</strong>
            </div>
          </div>
        </div>

        <div className="term-risk-cell">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span className="term-stat-lbl">Open P&amp;L &amp; Exposure</span>
            <button type="button" className="term-mini-btn is-danger" onClick={openFlattenReview}>
              Flatten F
            </button>
          </div>
          <div className={`term-risk-num ${totalUpnl >= 0n ? 't-up' : 't-down'}`}>{hide(num.moneyChange(toFixedString(totalUpnl, 2)))}</div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--t-text-2)' }}>
            <span className="t-up">Long {hide(num.money(toFixedString(longNotional, 0)))}</span>
            <span className="t-down">Short {hide(num.money(toFixedString(shortNotional, 0)))}</span>
          </div>
        </div>
      </div>

      {/* Middle Band: Equity Curve + 14D P&L by Day */}
      <div className="term-home-mid">
        <div className="term-home-pane">
          <div className="term-panel-bar">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <strong style={{ fontSize: 11.5 }}>Equity Curve</strong>
              <span className="t-mono t-up" style={{ fontSize: 11 }}>
                {hide(num.money(toFixedString(totalEquity, 2)))}
              </span>
            </div>
            <div className="term-tabs">
              {PERIODS.map((p) => (
                <button key={p} type="button" className="term-tab" data-active={period === p} onClick={() => setPeriod(p)}>
                  {p}
                </button>
              ))}
            </div>
          </div>
          <div style={{ flex: 1, minHeight: 0, padding: '4px 6px' }}>
            <EquityLineChart points={snap.equityCurve} label="Account equity curve" />
          </div>
        </div>

        <div className="term-home-pane">
          <div className="term-panel-bar">
            <strong style={{ fontSize: 11.5 }}>P&amp;L by Day (14D)</strong>
            <div style={{ display: 'flex', gap: 10, fontFamily: 'var(--t-font-mono)', fontSize: 11 }}>
              <span className={net14d >= 0n ? 't-up' : 't-down'}>Net {hide(num.moneyChange(toFixedString(net14d, 2)))}</span>
              <span className="t-muted">
                {winDays}/{snap.dailyPnl.length} green
              </span>
            </div>
          </div>
          <DailyPnlChart days={snap.dailyPnl} />
        </div>
      </div>

      {/* Bottom Band: All Positions / Balances / Pinned (left) + Open Orders & Activity (right) */}
      <div className="term-home-bot">
        <div className="term-home-pane">
          <div className="term-panel-bar">
            <div className="term-tabs">
              <button type="button" className="term-tab" data-active={leftTab === 'positions'} onClick={() => setLeftTab('positions')}>
                All positions <span className="term-count-badge">{snap.positions.length}</span>
              </button>
              <button type="button" className="term-tab" data-active={leftTab === 'balances'} onClick={() => setLeftTab('balances')}>
                Balances &amp; Accounts
              </button>
              <button type="button" className="term-tab" data-active={leftTab === 'pinned'} onClick={() => setLeftTab('pinned')}>
                Pinned <span className="term-count-badge">{mine.pins.length}</span>
              </button>
            </div>
            <button type="button" className="term-mini-btn" onClick={() => navigate('/trade/futures')}>
              Open Pro Desk ↗
            </button>
          </div>

          {leftTab === 'positions' ? (
            <div className="term-table-wrap">
              <table className="term-table" data-testid="term-home-positions">
                <thead>
                  <tr>
                    <th style={{ width: '15%' }}>Market</th>
                    <th style={{ width: '10%' }} className="is-left">
                      Side
                    </th>
                    <th style={{ width: '11%' }}>Size</th>
                    <th style={{ width: '12%' }}>Entry</th>
                    <th style={{ width: '12%' }}>Mark</th>
                    <th style={{ width: '17%' }}>uPnL (%)</th>
                    <th style={{ width: '11%' }}>Liq</th>
                    <th style={{ width: '12%' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {snap.positions.map((p) => {
                    const up = n(p.unrealisedPnl) >= 0n;
                    return (
                      <tr key={p.symbol} data-thing={`position:${p.symbol}`}>
                        <td>
                          <strong>{p.symbol}</strong>{' '}
                          <span className="t-muted" style={{ fontSize: 10.5 }}>
                            {Math.round(p.leverageBps / 10_000)}x
                          </span>
                        </td>
                        <td className="is-left">
                          <span className={`term-side-tag ${p.side === 'long' ? 'is-long' : 'is-short'}`}>{p.side.toUpperCase()}</span>
                        </td>
                        <td>{hide(p.size)}</td>
                        <td>{p.entryPrice}</td>
                        <td>{p.markPrice}</td>
                        <td className={up ? 't-up' : 't-down'}>
                          {hide(`${num.moneyChange(p.unrealisedPnl)} (${up ? '+' : ''}${p.pnlPct}%)`)}
                        </td>
                        <td className="t-warn">{p.liquidationPrice}</td>
                        <td>
                          <div className="term-row-actions">
                            <button
                              type="button"
                              className="term-mini-btn"
                              onClick={() => {
                                if (p.source === 'foundation') openForm({ form: 'close', symbol: p.symbol, part: 'half' }, true);
                                else {
                                  const half = toFixedString(n(p.size) / 2n, 4);
                                  openForm(
                                    { form: 'trade', side: p.side === 'long' ? 'sell' : 'buy', coin: p.coin, amount: half, unit: 'coin' },
                                    false,
                                  );
                                }
                              }}
                            >
                              50%
                            </button>
                            <button
                              type="button"
                              className="term-more-btn"
                              aria-label={`Actions for ${p.symbol}`}
                              onClick={(e) => {
                                const r = e.currentTarget.getBoundingClientRect();
                                openPageMenu(
                                  { kind: 'position', symbol: p.symbol },
                                  Math.min(r.left - 180, window.innerWidth - 260),
                                  Math.max(8, r.top - 220),
                                );
                              }}
                            >
                              ⋯
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : leftTab === 'balances' ? (
            <div className="term-table-wrap">
              <table className="term-table" data-testid="term-home-balances">
                <thead>
                  <tr>
                    <th style={{ width: '24%' }}>Account / Asset</th>
                    <th style={{ width: '16%' }} className="is-left">
                      Where held
                    </th>
                    <th style={{ width: '16%' }}>Available</th>
                    <th style={{ width: '16%' }}>Locked</th>
                    <th style={{ width: '16%' }}>Total (USD)</th>
                    <th style={{ width: '12%' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  <tr data-thing="balance:futures">
                    <td>
                      <strong>USDC · Futures</strong>
                    </td>
                    <td className="is-left t-muted">Trading venue</td>
                    <td>{hide(num.money(futuresFree))}</td>
                    <td>{hide(num.money(toFixedString(totalMarginUsed, 2)))}</td>
                    <td>{hide(num.money(toFixedString(perpEquity, 2)))}</td>
                    <td>
                      <button type="button" className="term-mini-btn" onClick={() => openForm({ form: 'move', from: 'futures' })}>
                        Move
                      </button>
                    </td>
                  </tr>
                  <tr data-thing="balance:spot">
                    <td>
                      <strong>USDC · Spot</strong>
                    </td>
                    <td className="is-left t-muted">Spot account</td>
                    <td>{hide(num.money(spotCash))}</td>
                    <td className="t-muted">$0.00</td>
                    <td>{hide(num.money(spotCash))}</td>
                    <td>
                      <button type="button" className="term-mini-btn" onClick={() => openForm({ form: 'deposit', method: 'bank' })}>
                        Deposit
                      </button>
                    </td>
                  </tr>
                  <tr data-thing="coin:BTC">
                    <td>
                      <strong>BTC · Spot</strong>
                    </td>
                    <td className="is-left t-muted">Spot account</td>
                    <td>0.0412 BTC</td>
                    <td className="t-muted">0</td>
                    <td>{hide('$2,424.50')}</td>
                    <td>
                      <button type="button" className="term-mini-btn" onClick={() => navigate('/coin/BTC')}>
                        Open
                      </button>
                    </td>
                  </tr>
                  <tr data-thing="balance:cash">
                    <td>
                      <strong>Self-custody Wallet</strong>
                    </td>
                    <td className="is-left t-muted">Connected wallet</td>
                    <td>{hide('$4,905.74')}</td>
                    <td className="t-muted">$0.00</td>
                    <td>{hide('$4,905.74')}</td>
                    <td>
                      <button type="button" className="term-mini-btn" onClick={() => openForm({ form: 'deposit', method: 'crypto' })}>
                        Fund
                      </button>
                    </td>
                  </tr>
                  <tr>
                    <td>
                      <strong>EUR · Spending</strong>
                    </td>
                    <td className="is-left t-muted">Demo partner</td>
                    <td>{hide('$10.00')}</td>
                    <td className="t-muted">$0.00</td>
                    <td>{hide('$10.00')}</td>
                    <td>
                      <span className="t-muted" style={{ fontSize: 10.5 }}>
                        Card
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          ) : (
            <div style={{ padding: 10, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {mine.pins.length === 0 ? (
                <span className="t-muted" style={{ fontSize: 12 }}>
                  No pinned items yet. Press ⌘K on any coin, position or balance and choose &ldquo;Pin to Home&rdquo;.
                </span>
              ) : (
                mine.pins.map((pin) => (
                  <div
                    key={pin.thing}
                    data-thing={pin.thing}
                    style={{
                      border: '1px solid var(--t-hairline-strong)',
                      borderRadius: 6,
                      padding: '6px 10px',
                      minWidth: pin.size === 2 ? 220 : 140,
                      fontFamily: 'var(--t-font-mono)',
                      fontSize: 12,
                    }}
                  >
                    {pin.thing}
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* Right Bottom Pane: Open Orders + Recent Activity */}
        <div className="term-home-pane">
          <div className="term-panel-bar">
            <strong style={{ fontSize: 11.5 }}>
              Open Orders{' '}
              <span className="term-count-badge" style={{ marginLeft: 4 }}>
                {snap.orders.length}
              </span>
            </strong>
            <span className="t-muted" style={{ fontSize: 11 }}>
              Single-order × cancels immediately
            </span>
          </div>
          <div style={{ maxHeight: 118, overflowY: 'auto', borderBottom: '1px solid var(--t-hairline)' }}>
            <table className="term-table">
              <thead>
                <tr>
                  <th style={{ width: '25%' }}>Market</th>
                  <th style={{ width: '16%' }} className="is-left">
                    Side
                  </th>
                  <th style={{ width: '22%' }}>Price</th>
                  <th style={{ width: '20%' }}>Size</th>
                  <th style={{ width: '17%' }}>Cancel</th>
                </tr>
              </thead>
              <tbody>
                {snap.orders.map((o) => (
                  <tr key={o.id} data-thing={`order:${o.id}`}>
                    <td>
                      <strong>{o.symbol}</strong>
                    </td>
                    <td className="is-left">
                      <span className={`term-side-tag ${o.side === 'buy' ? 'is-long' : 'is-short'}`}>{o.side.toUpperCase()}</span>
                    </td>
                    <td>{o.price}</td>
                    <td>
                      {o.amount} {o.coin}
                    </td>
                    <td>
                      <button
                        type="button"
                        className="term-mini-btn is-danger"
                        onClick={() => {
                          cancelTerminalOrder(o.id);
                          say('Order cancelled', `${o.symbol} @ ${o.price}`);
                        }}
                      >
                        ×
                      </button>
                    </td>
                  </tr>
                ))}
                {snap.orders.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ textAlign: 'center', color: 'var(--t-text-3)' }}>
                      No resting orders
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          <div className="term-panel-bar">
            <strong style={{ fontSize: 11.5 }}>Recent Activity</strong>
            <span className="t-muted" style={{ fontSize: 11 }}>
              All fees labelled Fee
            </span>
          </div>
          <div className="term-table-wrap">
            <table className="term-table">
              <tbody>
                <tr>
                  <td style={{ width: '54%' }}>ETH-PERP short opened</td>
                  <td className="t-muted" style={{ width: '22%' }}>
                    Today 11:00
                  </td>
                  <td className="t-down" style={{ width: '24%' }}>
                    -$1.79 Fee
                  </td>
                </tr>
                <tr>
                  <td>BTC-PERP long added</td>
                  <td className="t-muted">Today 09:55</td>
                  <td className="t-down">-$3.03 Fee</td>
                </tr>
                <tr>
                  <td>SOL-PERP long opened</td>
                  <td className="t-muted">Today 09:22</td>
                  <td className="t-down">-$1.36 Fee</td>
                </tr>
                <tr>
                  <td>Deposit settled (USDC)</td>
                  <td className="t-muted">Yesterday</td>
                  <td className="t-up">+$2,500.00</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
