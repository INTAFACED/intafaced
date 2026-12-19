import { useMemo, useState } from 'react';
import { Icon } from '@intafaced/ui/app';
import { navigate } from '../../app/location';
import { num } from '../../data/figures';
import { openForm } from '../box/ui';
import { isStarred, doActionStar } from './star';
import { coinName, n, useWorld, type Coin } from '../box/store';
import { Chart } from './Chart';
import { Frame } from './Frame';
import { fundingOf, useLive } from './live';
import { livePositions, pct, tone, toNum } from './money';
import { CoinMark, Live, More, Panel, Spark } from './parts';

type Tab = 'fav' | 'all' | 'spot' | 'perp' | 'up' | 'down';
type Sort = 'volume' | 'change' | 'name' | 'price';

export function Markets({ path, search }: { path: string; search: string }) {
  const w = useWorld();
  useLive();
  const [tab, setTab] = useState<Tab>('all');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ by: Sort; down: boolean }>({ by: 'volume', down: true });
  const [chosen, setChosen] = useState<string>(() => new URLSearchParams(search).get('coin') ?? 'BTC');
  const counts = useMemo(
    () => ({
      fav: w.coins.filter((c) => isStarred(c.coin)).length,
      all: w.coins.length,
      spot: w.coins.filter((c) => c.spot).length,
      perp: w.coins.filter((c) => c.perp).length,
      up: w.coins.filter((c) => n(c.change) > 0n).length,
      down: w.coins.filter((c) => n(c.change) < 0n).length,
    }),
    [w.coins],
  );
  const rows = useMemo(() => {
    const words = q.trim().toLowerCase();
    let list = w.coins.filter((c) =>
      tab === 'fav'
        ? isStarred(c.coin)
        : tab === 'spot'
          ? c.spot
          : tab === 'perp'
            ? c.perp
            : tab === 'up'
              ? n(c.change) > 0n
              : tab === 'down'
                ? n(c.change) < 0n
                : true,
    );
    if (words) list = list.filter((c) => c.coin.toLowerCase().includes(words) || c.name.toLowerCase().includes(words));
    const key = (c: Coin) =>
      sort.by === 'volume' ? n(c.volume) : sort.by === 'change' ? n(c.change) : sort.by === 'price' ? n(c.last) : 0n;
    list = [...list].sort((a, b) => {
      if (sort.by === 'name') return sort.down ? b.coin.localeCompare(a.coin) : a.coin.localeCompare(b.coin);
      const d = key(a) - key(b);
      return (d > 0n ? 1 : d < 0n ? -1 : 0) * (sort.down ? -1 : 1);
    });
    if (tab === 'up') list.sort((a, b) => (n(b.change) > n(a.change) ? 1 : -1));
    if (tab === 'down') list.sort((a, b) => (n(a.change) > n(b.change) ? 1 : -1));
    return list;
  }, [w.coins, tab, q, sort]);
  const pick = rows.find((c) => c.coin === chosen) ?? w.coins.find((c) => c.coin === chosen) ?? rows[0];
  const head = (by: Sort, label: string) => (
    <th aria-sort={sort.by === by ? (sort.down ? 'descending' : 'ascending') : undefined}>
      <button type="button" onClick={() => setSort({ by, down: sort.by === by ? !sort.down : true })}>
        {label}
        {sort.by === by ? <span aria-hidden="true">{sort.down ? ' ▾' : ' ▴'}</span> : null}
      </button>
    </th>
  );
  const movers = [...w.coins].sort((a, b) => (n(b.change) > n(a.change) ? 1 : -1));
  return (
    <Frame path={path} bar={<h1 className="evo-title">Markets</h1>}>
      <div className="evo-page evo-markets">
        <Panel
          className="evo-mlist"
          name="Markets"
          tabs={
            <div className="evo-mfilter">
              <label className="evo-find">
                <Icon name="search" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search markets" aria-label="Search markets" />
              </label>
              <div className="evo-tabs" role="tablist" aria-label="Which markets">
                {(
                  [
                    ['fav', 'Favourites'],
                    ['all', 'All'],
                    ['spot', 'Spot'],
                    ['perp', 'Perps'],
                    ['up', 'Gainers'],
                    ['down', 'Losers'],
                  ] as const
                ).map(([id, label]) => (
                  <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}>
                    {label} <b className="evo-count">{counts[id]}</b>
                  </button>
                ))}
              </div>
            </div>
          }
          right={<span className="evo-dim evo-small">Amounts in USDC · verified to trade</span>}
        >
          {rows.length === 0 ? (
            <div className="evo-empty">
              No market matches “{q}”.{' '}
              <button type="button" className="evo-btn evo-btn--quiet" onClick={() => setQ('')}>
                Clear
              </button>
            </div>
          ) : (
            <table className="evo-table evo-table--markets">
              <colgroup>
                <col style={{ width: 28 }} />
                <col style={{ width: '17%' }} />
                <col />
                <col />
                <col />
                <col />
                <col />
                <col style={{ width: 84 }} />
                <col style={{ width: 188 }} />
              </colgroup>
              <thead>
                <tr>
                  <th aria-label="Watch" />
                  {head('name', 'Market')}
                  {head('price', 'Price')}
                  {head('change', '24 h')}
                  {head('volume', 'Volume 24 h')}
                  <th>Funding 1 h</th>
                  <th>Open interest</th>
                  <th>Last 24 h</th>
                  <th aria-label="Actions" />
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 400).map((c) => {
                  const line = w.lines[c.coin]?.map(toNum) ?? [];
                  return (
                    <tr
                      key={c.coin}
                      data-thing={`coin:${c.coin}`}
                      data-bar-row="markets"
                      tabIndex={0}
                      aria-selected={c.coin === pick?.coin}
                      onClick={(e) => !(e.target as Element).closest('button') && setChosen(c.coin)}
                      onDoubleClick={() => navigate(`/coin/${c.coin}`)}
                      onKeyDown={(e) => e.key === 'Enter' && navigate(`/coin/${c.coin}`)}
                    >
                      <td>
                        <button
                          type="button"
                          className="evo-star"
                          aria-pressed={isStarred(c.coin)}
                          aria-label={`Watch ${c.coin}`}
                          onClick={() => doActionStar(c.coin)}
                        >
                          <Icon name="star" />
                        </button>
                      </td>
                      <td>
                        <span className="evo-mkt">
                          <CoinMark coin={c.coin} />
                          <b>{c.coin}</b>
                          <span className="evo-dim">{c.name}</span>
                        </span>
                      </td>
                      <td className="evo-num">
                        <Live value={num.price(c.last)} />
                      </td>
                      <td className="evo-num" data-tone={tone(n(c.change))}>
                        {pct(n(c.change))}
                      </td>
                      <td className="evo-num">{num.volume(c.volume ?? '0', '').trim()}</td>
                      {c.perp ? (
                        <>
                          <td className="evo-num" data-tone={tone(n(fundingOf(c.coin).rate))}>
                            {num.rate(fundingOf(c.coin).rate)}
                          </td>
                          <td className="evo-num">{num.volume(fundingOf(c.coin).oi, '').trim()}</td>
                        </>
                      ) : (
                        <>
                          <td className="evo-num evo-dim">—</td>
                          <td className="evo-num evo-dim">—</td>
                        </>
                      )}
                      <td>
                        <Spark points={line} up={n(c.change) >= 0n} />
                      </td>
                      <td className="evo-actions">
                        {c.spot ? (
                          <button type="button" className="evo-chip" onClick={() => openForm({ form: 'trade', side: 'buy', coin: c.coin })}>
                            Buy
                          </button>
                        ) : null}
                        {c.spot ? (
                          <button
                            type="button"
                            className="evo-chip"
                            onClick={() => openForm({ form: 'trade', side: 'sell', coin: c.coin })}
                          >
                            Sell
                          </button>
                        ) : null}
                        {c.perp ? (
                          <button type="button" className="evo-chip" onClick={() => navigate(`/trade/futures?symbol=${c.perp}`)}>
                            Pro Desk
                          </button>
                        ) : null}
                        <More thing={`coin:${c.coin}`} label={c.coin} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {rows.length > 0 && rows.length <= 40 ? <Heat coins={rows} /> : null}
        </Panel>
        <div className="evo-mside">
          {pick ? <Selected c={pick} /> : null}
          <Panel className="evo-movers" name="What’s moving" tabs={<span className="evo-panel__title">What’s moving · 24 h</span>}>
            <ul className="evo-list">
              {[...movers.slice(0, 3), ...movers.slice(-2)].map((c) => (
                <li key={c.coin} data-thing={`coin:${c.coin}`} tabIndex={0} onClick={() => setChosen(c.coin)}>
                  <span className="evo-mkt">
                    <CoinMark coin={c.coin} />
                    <b>{c.coin}</b>
                    <span className="evo-dim">{c.name}</span>
                  </span>
                  <span className="evo-num" data-tone={tone(n(c.change))}>
                    {pct(n(c.change))}
                  </span>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
    </Frame>
  );
}

function Selected({ c }: { c: Coin }) {
  const held = livePositions().find((p) => p.coin === c.coin);
  return (
    <Panel
      className="evo-msel"
      name={`${c.name} selected`}
      tabs={
        <span className="evo-mkt evo-mkt--head">
          <CoinMark coin={c.coin} />
          <b>{coinName(c.coin)}</b>
          <span className="evo-dim">{c.coin}</span>
        </span>
      }
      right={
        <button type="button" className="evo-chip" onClick={() => navigate(`/coin/${c.coin}`)}>
          Open
        </button>
      }
    >
      <div className="evo-msel__price">
        <Live value={num.price(c.last)} className="evo-num evo-num--xl" />
        <span className="evo-num" data-tone={tone(n(c.change))}>
          {pct(n(c.change))} today
        </span>
      </div>
      <div className="evo-msel__chart">
        <Chart coin={c.coin} mode="line" last={48} axis={false} />
      </div>
      {held ? (
        <p className="evo-small">
          You hold a {held.side} of {num.coin(held.size)} {c.coin}.
        </p>
      ) : null}
      <div className="evo-msel__keys">
        {c.spot ? (
          <button type="button" className="evo-btn" onClick={() => openForm({ form: 'trade', side: 'buy', coin: c.coin })}>
            Buy {c.coin}
          </button>
        ) : (
          <span className="evo-small evo-dim">Spot is not offered here for {c.coin}.</span>
        )}
        {c.perp ? (
          <button type="button" className="evo-btn evo-btn--quiet" onClick={() => navigate(`/trade/futures?symbol=${c.perp}`)}>
            Pro Desk
          </button>
        ) : null}
      </div>
    </Panel>
  );
}

/**
 * The 24 h map under a short list: each market's tile grows with its volume and is tinted by its move, so the
 * room reads at a glance and the space under eight markets is not left empty.
 */
function Heat({ coins }: { coins: Coin[] }) {
  // Screen geometry only: tile areas follow the square root of volume, so the smallest market stays readable.
  const root = coins.map((c) => Math.sqrt(Math.max(1, toNum(n(c.volume ?? '0')))));
  const floor = Math.max(...root) * 0.12;
  const items = coins.map((c, i) => ({ c, w: Math.max(floor, root[i]!) })).sort((a, b) => b.w - a.w);
  type Box = { c: Coin; x: number; y: number; w: number; h: number };
  const out: Box[] = [];
  const split = (list: typeof items, x: number, y: number, w: number, h: number, wide: boolean) => {
    if (list.length === 1) return void out.push({ c: list[0]!.c, x, y, w, h });
    const total = list.reduce((a, i) => a + i.w, 0);
    let acc = 0;
    let k = 0;
    while (k < list.length - 1 && acc + list[k]!.w <= total / 2) acc += list[k++]!.w;
    if (k === 0) acc = list[k++]!.w;
    const f = acc / total;
    if (wide) {
      split(list.slice(0, k), x, y, w * f, h, false);
      split(list.slice(k), x + w * f, y, w * (1 - f), h, false);
    } else {
      split(list.slice(0, k), x, y, w, h * f, true);
      split(list.slice(k), x, y + h * f, w, h * (1 - f), true);
    }
  };
  if (items.length) split(items, 0, 0, 100, 100, true);
  return (
    <div className="evo-heat" aria-label="Markets by volume, tinted by 24 h move" role="list">
      <div className="evo-heat__head evo-small evo-dim">Map · size is 24 h volume, colour is the move</div>
      <div className="evo-heat__tiles">
        {out.map(({ c, x, y, w, h }) => {
          const ch = toNum(n(c.change));
          const strength = Math.min(1, Math.abs(ch) / 0.06);
          return (
            <button
              type="button"
              role="listitem"
              key={c.coin}
              data-thing={`coin:${c.coin}`}
              className="evo-heat__tile"
              data-tone={ch > 0 ? 'up' : ch < 0 ? 'down' : undefined}
              style={{
                insetInlineStart: `${x}%`,
                insetBlockStart: `${y}%`,
                inlineSize: `${w}%`,
                blockSize: `${h}%`,
                ['--s' as string]: strength.toFixed(2),
              }}
              onClick={() => navigate(`/coin/${c.coin}`)}
            >
              <span className="evo-mkt">
                <CoinMark coin={c.coin} />
                <b>{c.coin}</b>
                <span className="evo-dim evo-small">{c.name}</span>
              </span>
              <span className="evo-num">{pct(n(c.change))}</span>
              <span className="evo-num evo-dim evo-small evo-heat__vol">{num.volume(c.volume ?? '0', 'USDC')}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
