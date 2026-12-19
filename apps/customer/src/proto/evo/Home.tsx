import { useMemo, useState } from 'react';
import { Icon } from '@intafaced/ui/app';
import { navigate } from '../../app/location';
import { times } from '../../data/decimal';
import { num } from '../../data/figures';
import { openBox, openForm } from '../box/ui';
import { coinName, n, useWorld } from '../box/store';
import { Chart } from './Chart';
import { bali } from './CoinPage';
import { useFills } from './fills';
import { Frame } from './Frame';
import { candlesOf, useLive, type Candle } from './live';
import { account, coinAmt, livePositions, markOf, pct, tone, toNum, usd, usdSigned } from './money';
import { CoinMark, Live, More, Panel, Seg } from './parts';

const PERIODS = [
  ['24', '1D'],
  ['168', '1W'],
  ['240', 'All'],
] as const;

/**
 * Home's balance line, worked out from the demo account: today's total, walked back through each position's
 * hourly closes. Screen geometry only (numbers in a chart); the figures above it stay in scaled bigint.
 */
function useBalanceLine(hours: number): Candle[] | null {
  const live = useLive();
  return useMemo(() => {
    const a = account();
    const now = toNum(a.total);
    const pos = livePositions();
    const series = pos.map((p) => ({ p, k: candlesOf(p.coin) }));
    if (series.some((s) => !s.k)) return null;
    const len = Math.min(hours, ...series.map((s) => s.k!.length));
    const base = series[0]?.k?.slice(-len) ?? [];
    return base.map((b, i) => {
      let v = now;
      for (const { p, k } of series) {
        const close = k!.slice(-len)[i]!.c;
        const sign = p.side === 'long' ? 1 : -1;
        v -= sign * toNum(n(p.size)) * (toNum(p.mark) - close);
      }
      return { t: b.t, o: v, h: v, l: v, c: v, v: 0 };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hours, live]);
}

export function Home({ path }: { path: string }) {
  const w = useWorld();
  useLive();
  const [period, setPeriod] = useState<(typeof PERIODS)[number][0]>('24');
  const a = account();
  const pos = livePositions();
  const line = useBalanceLine(Number(period));
  const first = line?.[0]?.c ?? null;
  const change = first === null ? null : toNum(a.total) - first;
  const fills = useFills();
  const movers = [...w.coins].sort((x, y) => (n(y.change) > n(x.change) ? 1 : -1));
  const exposure = pos.reduce((a, p) => a + p.value, 0n);
  const balances: [string, string, bigint, string][] = [
    ['USDC', 'Cash in Spot', n(w.cash.spot), 'balance:spot'],
    ['USDC', 'Cash in Futures', n(w.cash.futures), 'balance:futures'],
    ...Object.entries(w.held).map(([coin, amount]): [string, string, bigint, string] => [
      coin,
      coinName(coin),
      times(n(amount), markOf(coin)),
      `coin:${coin}`,
    ]),
  ];
  return (
    <Frame path={path} bar={<h1 className="evo-title">Home</h1>}>
      <div className="evo-page evo-home">
        <section className="evo-band" aria-label="Everything you have">
          <div className="evo-band__total">
            <span className="evo-dim">Everything you have</span>
            <Live value={usd(a.total)} className="evo-num evo-num--hero" />
            <span className="evo-num" data-tone={change === null ? 'flat' : change >= 0 ? 'up' : 'down'}>
              {change === null
                ? '—'
                : `${change >= 0 ? '▲' : '▼'} ${Math.abs(change).toLocaleString('en-US', { style: 'currency', currency: 'USD' })}`}{' '}
              <span className="evo-dim">
                {PERIODS.find(([id]) => id === period)![1] === '1D'
                  ? 'today'
                  : `this ${PERIODS.find(([id]) => id === period)![1] === '1W' ? 'week' : 'period'}`}
              </span>
            </span>
          </div>
          <div className="evo-band__spend">
            <span className="evo-dim">Spendable now</span>
            <strong className="evo-num">{usd(n(w.cash.spot))}</strong>
          </div>
          <div className="evo-band__spend">
            <span className="evo-dim">Open P&L</span>
            <strong className="evo-num" data-tone={tone(a.upnl)}>
              <Live value={usdSigned(a.upnl)} />
            </strong>
          </div>
          <div className="evo-band__keys">
            <button type="button" className="evo-btn" onClick={() => openForm({ form: 'deposit', method: 'bank' })}>
              <Icon name="deposit" /> Deposit
            </button>
            <button type="button" className="evo-btn evo-btn--quiet" onClick={() => openForm({ form: 'withdraw', method: 'bank' })}>
              <Icon name="withdraw" /> Withdraw
            </button>
            <button type="button" className="evo-btn evo-btn--quiet" onClick={() => openForm({ form: 'move', from: 'futures' })}>
              <Icon name="swap" /> Move
            </button>
            <button type="button" className="evo-btn evo-btn--quiet" onClick={() => openBox('buy ')}>
              <Icon name="plus" /> Buy
            </button>
          </div>
        </section>
        <Panel
          className="evo-home__chart"
          name="Your balance over time"
          tabs={<span className="evo-panel__title">Balance</span>}
          right={<Seg small label="Period" value={period} set={setPeriod} items={PERIODS} />}
        >
          <div className="evo-chart">
            <Chart coin="BTC" mode="line" series={line} last={Number(period)} name="Your balance" />
          </div>
        </Panel>
        <Panel
          className="evo-home__money"
          name="Money"
          tabs={<span className="evo-panel__title">Money</span>}
          right={
            <button type="button" className="evo-chip" onClick={() => navigate('/money')}>
              Open Money
            </button>
          }
        >
          <div className="evo-accounts">
            {(
              [
                ['Wallet', 'Cash and coins you can spend or send', a.spot + a.held, 'balance:spot'],
                ['Trading', 'Futures equity on Hyperliquid testnet', a.equity, 'balance:futures'],
              ] as const
            ).map(([name, what, value, thing]) => (
              <div key={name} className="evo-acct" data-thing={thing} data-bar-row="money-account" tabIndex={0}>
                <span>
                  <b>{name}</b>
                  <span className="evo-dim evo-small">{what}</span>
                </span>
                <span className="evo-num">{usd(value)}</span>
              </div>
            ))}
            <div className="evo-acct" aria-disabled="true">
              <span>
                <b>Spending</b>
                <span className="evo-dim evo-small">Card partner not connected on the beta</span>
              </span>
              <span className="evo-dim">Not set up</span>
            </div>
          </div>
          <dl className="evo-sum">
            <div>
              <dt>Withdrawable now</dt>
              <dd className="evo-num">{usd(n(w.cash.spot))}</dd>
            </div>
            <div>
              <dt>Locked as margin</dt>
              <dd className="evo-num">{usd(a.used)}</dd>
            </div>
            <div>
              <dt>Moving</dt>
              <dd className="evo-num">{usd(0n)}</dd>
            </div>
          </dl>
        </Panel>
        <Panel
          className="evo-home__pos"
          name="Positions"
          tabs={
            <span className="evo-panel__title">
              Positions <b className="evo-count">{pos.length} open</b>
            </span>
          }
          right={
            <button type="button" className="evo-chip evo-chip--door" onClick={() => navigate('/trade/futures')}>
              <Icon name="desk" /> Pro Desk
            </button>
          }
        >
          <table className="evo-table">
            <colgroup>
              <col style={{ width: 132 }} />
              <col />
              <col />
              <col />
              <col style={{ width: '30%' }} />
              <col style={{ width: 34 }} />
            </colgroup>
            <thead>
              <tr>
                <th>Market</th>
                <th>Size</th>
                <th>Worth</th>
                <th>Entry</th>
                <th>Result</th>
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {pos.map((p) => (
                <tr
                  key={p.symbol}
                  data-thing={`position:${p.symbol}`}
                  data-bar-row="home-position"
                  tabIndex={0}
                  onClick={(e) => !(e.target as Element).closest('button') && navigate(`/trade/futures?symbol=${p.symbol}`)}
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
                  <td className="evo-num">
                    {coinAmt(n(p.size))} <span className="evo-dim">{p.coin}</span>
                  </td>
                  <td className="evo-num">{usd(p.value)}</td>
                  <td className="evo-num">{num.price(p.entryPrice)}</td>
                  <td className="evo-num" data-tone={tone(p.pnl)}>
                    <Live value={usdSigned(p.pnl)} /> <span className="evo-pct">{pct(p.pnlPct)}</span>
                  </td>
                  <td className="evo-actions">
                    <More thing={`position:${p.symbol}`} label={`${p.coin} position`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="evo-subhead">
            Waiting orders <b className="evo-count">{w.orders.length}</b>
          </div>
          <table className="evo-table">
            <colgroup>
              <col style={{ width: 132 }} />
              <col />
              <col />
              <col />
              <col style={{ width: '30%' }} />
              <col style={{ width: 34 }} />
            </colgroup>
            <tbody>
              {w.orders.map((o) => (
                <tr key={o.id} data-thing={`order:${o.id}`} tabIndex={0}>
                  <td>
                    <span className="evo-mkt">
                      <CoinMark coin={o.coin} />
                      <b>{o.coin}</b>
                      <span data-tone={o.side === 'buy' ? 'up' : 'down'}>{o.side === 'buy' ? 'Buy' : 'Sell'}</span>
                    </span>
                  </td>
                  <td className="evo-num">
                    {num.coin(o.amount)} <span className="evo-dim">{o.coin}</span>
                  </td>
                  <td className="evo-num">{usd(times(n(o.amount), n(o.price)))}</td>
                  <td className="evo-num">{num.price(o.price)}</td>
                  <td className="evo-dim">Waiting at limit</td>
                  <td className="evo-actions">
                    <More thing={`order:${o.id}`} label={`${o.coin} order`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <Panel className="evo-home__bal" name="Balances" tabs={<span className="evo-panel__title">Balances</span>}>
          <ul className="evo-list">
            {balances.map(([coin, name, value, thing]) => (
              <li key={name} data-thing={thing} data-bar-row="home-position" tabIndex={0}>
                <span className="evo-mkt">
                  <CoinMark coin={coin} />
                  <b>{name}</b>
                </span>
                <span className="evo-num">{usd(value)}</span>
              </li>
            ))}
          </ul>
          <div className="evo-subhead">Futures exposure · share of {usd(exposure)}</div>
          <ul className="evo-expo">
            {pos.map((p) => {
              const share = exposure > 0n ? Number((p.value * 10_000n) / exposure) / 100 : 0;
              return (
                <li key={p.symbol} data-thing={`position:${p.symbol}`} tabIndex={0}>
                  <span className="evo-mkt">
                    <CoinMark coin={p.coin} />
                    <b>{p.coin}</b>
                    <span className="evo-side-tag" data-side={p.side}>
                      {p.side === 'long' ? 'Long' : 'Short'}
                    </span>
                  </span>
                  <span className="evo-expo__bar" data-side={p.side} style={{ ['--w' as string]: `${share}%` }} />
                  <span className="evo-num evo-small">{share.toFixed(1)}%</span>
                </li>
              );
            })}
          </ul>
        </Panel>
        <Panel className="evo-home__moving" name="What’s moving" tabs={<span className="evo-panel__title">What’s moving · 24 h</span>}>
          <ul className="evo-list">
            {movers.slice(0, 6).map((c) => (
              <li key={c.coin} data-thing={`coin:${c.coin}`} tabIndex={0} onClick={() => navigate(`/coin/${c.coin}`)}>
                <span className="evo-mkt">
                  <CoinMark coin={c.coin} />
                  <b>{c.coin}</b>
                </span>
                <span className="evo-num">
                  <Live value={num.price(c.last)} />
                </span>
                <span className="evo-num" data-tone={tone(n(c.change))}>
                  {pct(n(c.change))}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
        <Panel
          className="evo-home__act"
          name="Recent activity"
          tabs={<span className="evo-panel__title">Recent activity</span>}
          right={
            <button type="button" className="evo-chip" onClick={() => navigate('/money/activity')}>
              See all
            </button>
          }
        >
          <ul className="evo-list">
            {(fills ?? []).slice(0, 16).map((f) => {
              const coin = f.symbol.split('-')[0]!;
              return (
                <li key={f.fillId}>
                  <span className="evo-mkt">
                    <CoinMark coin={coin} />
                    <b>
                      {f.side === 'buy' ? 'Bought' : 'Sold'} {coin}
                    </b>
                    <span className="evo-dim">{bali(f.filledAt)}</span>
                  </span>
                  <span className="evo-num">
                    {num.coin(f.amount)} {coin}
                  </span>
                  <span className="evo-num evo-dim" title="Fee">
                    Fee {usd(n(f.venueFee))}
                  </span>
                </li>
              );
            })}
          </ul>
        </Panel>
      </div>
    </Frame>
  );
}
