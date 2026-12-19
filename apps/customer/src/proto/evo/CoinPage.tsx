import { useState } from 'react';
import { Icon } from '@intafaced/ui/app';
import { navigate } from '../../app/location';
import { dec, ratio, times } from '../../data/decimal';
import { num } from '../../data/figures';
import { openForm } from '../box/ui';
import { coinName, getWorld, n, useWorld } from '../box/store';
import { Chart } from './Chart';
import { BookPanel } from './Desk';
import { useFills } from './fills';
import { Frame } from './Frame';
import { candlesOf, useLive } from './live';
import { coinAmt, livePositions, markOf, pct, price, tone, usd, usdSigned } from './money';
import { CoinMark, Live, More, Panel, Seg } from './parts';
import { doActionStar, isStarred } from './star';

const RANGES = [
  ['24', '1D'],
  ['168', '1W'],
  ['720', '1M'],
  ['2160', '3M'],
  ['8760', '1Y'],
] as const;

const ABOUT: Record<string, string> = {
  BTC: 'The first cryptocurrency, with a fixed supply of 21 million coins. Here it trades as a perpetual future on Hyperliquid’s test network.',
  ETH: 'The network most apps and tokens are built on. Here it trades spot and as a perpetual future.',
  SOL: 'A fast, low-fee network. Here it trades as a perpetual future.',
};

export function CoinPage({ path, coin }: { path: string; coin: string }) {
  const w = useWorld();
  useLive();
  const c = w.coins.find((x) => x.coin === coin);
  const [range, setRange] = useState<(typeof RANGES)[number][0]>('168');
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [amount, setAmount] = useState('');
  const [unit, setUnit] = useState<'usdc' | 'coin'>('usdc');
  const fills = useFills();
  const candles = candlesOf(coin) ?? [];
  const shown = candles.slice(-Number(range));
  const hi = shown.length ? Math.max(...shown.map((k) => k.h)) : null;
  const lo = shown.length ? Math.min(...shown.map((k) => k.l)) : null;
  const pos = livePositions().find((p) => p.coin === coin);
  const held = n(w.held[coin]);
  const mark = markOf(coin);
  const mine = (fills ?? []).filter((f) => f.symbol.startsWith(`${coin}-`));
  const orders = w.orders.filter((o) => o.coin === coin);
  const also = [...w.coins]
    .filter((x) => x.coin !== coin)
    .sort((a, b) => (n(b.change) > n(a.change) ? 1 : -1))
    .slice(0, 4);
  if (!c)
    return (
      <Frame path={path} bar={<h1 className="evo-title">{coin}</h1>}>
        <div className="evo-page">
          <Panel name={coin}>
            <div className="evo-empty">{coin} is not offered here.</div>
          </Panel>
        </div>
      </Frame>
    );
  const typed = dec(amount.trim() || null);
  const usdcAmt = typed === null ? null : unit === 'usdc' ? typed : times(typed, mark);
  const coinAmtV = typed === null ? null : unit === 'coin' ? typed : ratio(typed, mark);
  return (
    <Frame
      path={path}
      bar={
        <nav className="evo-crumbs" aria-label="Where you are">
          <a href="/trade" onClick={(e) => (e.preventDefault(), navigate('/trade'))}>
            Markets
          </a>
          <Icon name="chev" />
          <span>{coinName(coin)}</span>
        </nav>
      }
    >
      <div className="evo-page evo-coin">
        <div className="evo-coin__head">
          <span className="evo-mkt evo-mkt--head">
            <CoinMark coin={coin} />
            <b>{coinName(coin)}</b>
            <span className="evo-dim">{coin}</span>
          </span>
          <Live value={num.price(c.last)} className="evo-num evo-num--xl" />
          <span className="evo-num" data-tone={tone(n(c.change))}>
            {pct(n(c.change))} today
          </span>
          <span className="evo-coin__facts">
            <span>
              High <b className="evo-num">{hi === null ? '—' : price(dec(hi.toFixed(2))!)}</b>
            </span>
            <span>
              Low <b className="evo-num">{lo === null ? '—' : price(dec(lo.toFixed(2))!)}</b>
            </span>
            <span>
              Volume 24 h <b className="evo-num">{num.volume(c.volume ?? '0', 'USDC')}</b>
            </span>
          </span>
          <span className="evo-coin__keys">
            <button type="button" className="evo-chip" aria-pressed={isStarred(coin)} onClick={() => doActionStar(coin)}>
              <Icon name="star" /> {isStarred(coin) ? 'Watching' : 'Watch'}
            </button>
            <button type="button" className="evo-chip" onClick={() => openForm({ form: 'alert', coin })}>
              <Icon name="bell" /> Alert
            </button>
            {c.perp ? (
              <button type="button" className="evo-chip evo-chip--door" onClick={() => navigate(`/trade/futures?symbol=${c.perp}`)}>
                <Icon name="desk" /> Pro Desk
              </button>
            ) : null}
            <More thing={`coin:${coin}`} label={coin} />
          </span>
        </div>
        <Panel
          className="evo-coin__chart"
          name={`${coin} chart`}
          tabs={<Seg small label="Range" value={range} set={setRange} items={RANGES} />}
          right={
            shown.length < Number(range) ? (
              <span className="evo-small evo-dim">
                The demo holds {Math.round(candles.length / 24)} days of prices; older ones show as a gap.
              </span>
            ) : null
          }
        >
          <div className="evo-chart">
            <Chart coin={coin} mode="line" last={Number(range)} />
          </div>
        </Panel>
        <div className="evo-coin__side">
          <Panel
            className="evo-coin__ticket"
            name={`Buy or sell ${coin}`}
            tabs={
              <Seg
                small
                label="Side"
                value={side}
                set={setSide}
                items={[
                  ['buy', 'Buy'],
                  ['sell', 'Sell'],
                ]}
              />
            }
            right={<span className="evo-small evo-dim">Spot</span>}
          >
            <form
              className="evo-ticket__form"
              onSubmit={(e) => {
                e.preventDefault();
                if (amount.trim()) openForm({ form: 'trade', side, coin, amount: amount.trim(), unit }, true);
              }}
            >
              <label className="evo-field">
                <span>Amount</span>
                <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0" />
                <button
                  type="button"
                  className="evo-field__unit"
                  onClick={() => (setUnit(unit === 'usdc' ? 'coin' : 'usdc'), setAmount(''))}
                >
                  {unit === 'usdc' ? 'USDC' : coin} <Icon name="swap" />
                </button>
              </label>
              <dl className="evo-sum">
                <div>
                  <dt>{side === 'buy' ? 'You get about' : 'You sell'}</dt>
                  <dd className="evo-num">{coinAmtV === null ? '—' : `${coinAmt(coinAmtV)} ${coin}`}</dd>
                </div>
                <div>
                  <dt>{side === 'buy' ? 'You pay' : 'You get about'}</dt>
                  <dd className="evo-num">{usdcAmt === null ? '—' : usd(usdcAmt)}</dd>
                </div>
                <div>
                  <dt>Cash in Spot</dt>
                  <dd className="evo-num">{usd(n(getWorld().cash.spot))}</dd>
                </div>
              </dl>
              <button type="submit" className="evo-review" data-side={side === 'buy' ? 'long' : 'short'} disabled={!amount.trim()}>
                Review {side} <kbd>↵</kbd>
              </button>
              {c.perp ? (
                <button
                  type="button"
                  className="evo-btn evo-btn--quiet evo-btn--wide"
                  onClick={() => navigate(`/trade/futures?symbol=${c.perp}`)}
                >
                  More order types on the Pro Desk
                </button>
              ) : null}
            </form>
          </Panel>
          <Panel className="evo-coin__mine" name={`Your ${coin}`} tabs={<span className="evo-panel__title">Your {coin}</span>}>
            {pos || held > 0n ? (
              <dl className="evo-sum">
                {held > 0n ? (
                  <>
                    <div>
                      <dt>In Spot</dt>
                      <dd className="evo-num">
                        {coinAmt(held)} {coin}
                      </dd>
                    </div>
                    <div>
                      <dt>Worth</dt>
                      <dd className="evo-num">{usd(times(held, mark))}</dd>
                    </div>
                    <div>
                      <dt>Average price</dt>
                      <dd className="evo-dim">Not known</dd>
                    </div>
                  </>
                ) : null}
                {pos ? (
                  <>
                    <div>
                      <dt>
                        Futures {pos.side} {num.times(pos.leverageBps)}
                      </dt>
                      <dd className="evo-num">
                        {coinAmt(n(pos.size))} {coin}
                      </dd>
                    </div>
                    <div>
                      <dt>Entry</dt>
                      <dd className="evo-num">{num.price(pos.entryPrice)}</dd>
                    </div>
                    <div>
                      <dt>Result</dt>
                      <dd className="evo-num" data-tone={tone(pos.pnl)}>
                        {usdSigned(pos.pnl)} <span className="evo-pct">{pct(pos.pnlPct)}</span>
                      </dd>
                    </div>
                    <div>
                      <dt>Liq. est.</dt>
                      <dd className="evo-num">{pos.liq ? price(pos.liq) : '—'}</dd>
                    </div>
                  </>
                ) : null}
              </dl>
            ) : (
              <p className="evo-empty evo-empty--s">You don’t hold {coin}.</p>
            )}
          </Panel>
          {c.perp ? <BookPanel coin={coin} area="" compact /> : null}
          <Panel className="evo-coin__about" name={`About ${coin}`} tabs={<span className="evo-panel__title">About</span>}>
            <p className="evo-small">{ABOUT[coin] ?? `${coinName(coin)} trades here on Hyperliquid’s test network.`}</p>
            <div className="evo-coin__also">
              <span className="evo-small evo-dim">Also moving</span>
              {also.map((x) => (
                <button
                  key={x.coin}
                  type="button"
                  className="evo-chip"
                  data-thing={`coin:${x.coin}`}
                  onClick={() => navigate(`/coin/${x.coin}`)}
                >
                  {x.coin}{' '}
                  <span className="evo-num" data-tone={tone(n(x.change))}>
                    {pct(n(x.change))}
                  </span>
                </button>
              ))}
            </div>
          </Panel>
        </div>
        <Panel
          className="evo-coin__activity"
          name={`Your activity in ${coin}`}
          tabs={
            <span className="evo-panel__title">
              Your activity in {coin} <b className="evo-count">{mine.length + orders.length}</b>
            </span>
          }
        >
          <table className="evo-table">
            <thead>
              <tr>
                <th>What</th>
                <th>Price</th>
                <th>Size</th>
                <th>Fee</th>
                <th>When (Bali)</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id} data-thing={`order:${o.id}`} tabIndex={0}>
                  <td>
                    Waiting order to <span data-tone={o.side === 'buy' ? 'up' : 'down'}>{o.side}</span>
                  </td>
                  <td className="evo-num">{num.price(o.price)}</td>
                  <td className="evo-num">
                    {num.coin(o.amount)} {coin}
                  </td>
                  <td className="evo-dim">—</td>
                  <td className="evo-dim">Open</td>
                </tr>
              ))}
              {mine.map((f) => (
                <tr key={f.fillId}>
                  <td>
                    {f.side === 'buy' ? 'Bought' : 'Sold'}{' '}
                    <span className="evo-dim">· {f.symbol.endsWith('PERP') ? 'futures' : 'spot'}</span>
                  </td>
                  <td className="evo-num">{num.price(f.price)}</td>
                  <td className="evo-num">
                    {num.coin(f.amount)} {coin}
                  </td>
                  <td className="evo-num">{usd(n(f.venueFee))}</td>
                  <td className="evo-num evo-dim">{bali(f.filledAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </div>
    </Frame>
  );
}

export const bali = (iso: string) => {
  const d = new Date(Date.parse(iso) + 8 * 3_600_000);
  return `${d.getUTCDate()} ${d.toLocaleString('en', { month: 'short', timeZone: 'UTC' })} ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};
