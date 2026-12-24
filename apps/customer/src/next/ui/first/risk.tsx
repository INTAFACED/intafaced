/** Move the stop and the size changes underneath it. Size, loss and fee all come from search's own order preview. */
import { useMemo, useState, type PointerEvent } from 'react';
import { cmp, div, mul, round, sub, toPixel } from '../../base/dec.ts';
import { atStop } from '../../base/exits.ts';
import type { Candle, MarketId, Side } from '../../plug.ts';
import { useLive } from '../../base/use-live.ts';
import { Face, cash, many, pct, priced, tone, useKnown, useMarket, usePlug } from '../columns/kit.tsx';
import { reached } from '../desk/chart/noise.ts';
import { amount, showLine } from './entry.ts';

const options = ['BTC', 'ETH', 'SOL'];
export function Choose({ coin, change }: { coin: string; change: (coin: string) => void }) {
  const markets = useKnown(usePlug().markets);
  return (
    <div className="ft-switch" aria-label="Market">
      {options.map((b) => (
        <button type="button" key={b} aria-pressed={coin === b} onClick={() => change(b)}>
          {b}
        </button>
      ))}
      <select aria-label="More markets" value={options.includes(coin) ? '' : coin} onChange={(e) => change(e.target.value)}>
        <option disabled value="">
          More
        </option>
        {markets
          ?.filter((m) => m.kind === 'perp' && m.open && m.id === m.base + '-PERP' && !options.includes(m.base))
          .map((m) => (
            <option key={m.id} value={m.base}>
              {m.base}
            </option>
          ))}
      </select>
    </div>
  );
}
export function Sides({ side, change }: { side: Side; change: (s: Side) => void }) {
  return (
    <div className="ft-switch">
      {(['long', 'short'] as const).map((s) => (
        <button
          key={s}
          type="button"
          aria-pressed={s === side}
          className={s === side ? (s === 'long' ? 'up' : 'down') : ''}
          onClick={() => change(s)}
        >
          {s === 'long' ? 'Long' : 'Short'}
        </button>
      ))}
    </div>
  );
}
export function Tape({
  rows,
  mark,
  side,
  dist,
  onChange,
}: {
  rows: readonly Candle[];
  mark: string;
  side?: Side;
  dist?: number;
  onChange?: (n: number) => void;
}) {
  const data = rows.slice(-76);
  const now = toPixel(mark),
    up = side === 'short',
    span = now * 0.075;
  const hi = Math.max(now + (up ? span : 0), ...data.map((v) => v.h)),
    lo = Math.min(now - (!up ? span : 0), ...data.map((v) => v.l));
  const gap = Math.max(hi - lo, now * 0.012);
  const y = (v: number) => 5 + (90 * (hi - v)) / gap,
    actual = dist === undefined ? null : y(now * (1 + ((up ? 1 : -1) * dist) / 100));
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const price = hi - ((((e.clientY - r.top) / r.height) * 100 - 5) * gap) / 90;
    onChange?.(Math.max(0.2, Math.min(7, Math.round((up ? 1 : -1) * (price / now - 1) * 1000) / 10)));
  };
  return (
    <div
      className="ft-tape"
      data-movable={!!onChange || undefined}
      onPointerDown={(e) => {
        if (!onChange || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        move(e);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) move(e);
      }}
    >
      <svg viewBox="0 0 608 100" preserveAspectRatio="none" aria-hidden="true">
        {[12, 37, 62, 87].map((at) => (
          <path key={at} d={'M0 ' + at + 'H608'} stroke="var(--hair)" vectorEffect="non-scaling-stroke" />
        ))}
        {data.map((one, i) => {
          const x = (i + 76 - data.length) * 8 + 4;
          return (
            <g key={one.t} color={one.c >= one.o ? 'var(--up)' : 'var(--down)'}>
              <path d={'M' + x + ' ' + y(one.h) + 'V' + y(one.l)} stroke="currentColor" vectorEffect="non-scaling-stroke" />
              <rect
                x={x - 2.5}
                y={Math.min(y(one.o), y(one.c))}
                width={5}
                height={Math.max(0.85, Math.abs(y(one.c) - y(one.o)))}
                fill="currentColor"
              />
            </g>
          );
        })}
      </svg>
      <i className="ft-mark" style={{ top: y(now) + '%' }} />
      {actual !== null ? (
        <i className="ft-stop" style={{ top: actual + '%' }}>
          <span>Stop · {dist}%</span>
        </i>
      ) : null}
    </div>
  );
}

export function Risk({ first = 'ETH', initial = 'long' }: { first?: string; initial?: Side }) {
  const plug = usePlug(),
    [coin, select] = useState(first),
    [side, flip] = useState<Side>(initial),
    [dist, move] = useState(2);
  const market: MarketId = coin + '-PERP',
    m = useMarket(market);
  const quote = useLive(plug.quote(market)),
    account = useLive(plug.account);
  const day = useKnown(useMemo(() => plug.candles(market, '1d'), [market, plug])),
    hour = useKnown(useMemo(() => plug.candles(market, '1h'), [market, plug]));
  const start =
    account.is === 'known' && account.value.everything ? round(mul(account.value.everything, '0.01', 'floor'), 2, 'floor') : null;
  const [own, set] = useState<string | null>(null),
    risk = own ?? start ?? '';
  const good = amount(risk);
  const query = side + ' ' + coin + ' risk $' + risk + ' stop ' + dist + '%';
  const input = good && m && quote.is === 'known' ? plug.say(query, market) : null;
  const draft = input?.draft;
  const can = draft?.do === 'open' && draft.market === market && draft.side === side && draft.size.in === 'risk' && draft.stop !== 'none';
  const read = can ? plug.preview(draft) : null;
  const stop = can ? draft.stop : null,
    mark = quote.is === 'known' ? quote.value.mark : null;
  const share = stop && mark && cmp(mark, '0') > 0 ? Math.abs(toPixel(div(sub(stop, mark), mark, 'half-up'))) : dist / 100;
  const count = day ? reached(day, '1d', side === 'long' ? 'down' : 'up', share, Date.now()) : null;
  const issue = input?.problems.find((p) => p.weight === 'stops') ?? read?.problems.find((p) => p.weight === 'stops');
  return (
    <div className="ft-risk">
      <div className="ft-row">
        <h2>Try an idea</h2>
        <Choose coin={coin} change={select} />
        <Sides side={side} change={flip} />
      </div>
      <div className="ft-chart">
        <div className="ft-price">
          <Face of={coin} />
          <b>{coin}</b>
          <strong>{priced(m, mark)}</strong>
          {quote.is === 'known' ? <span className={tone(quote.value.change24h)}>{pct(quote.value.change24h)}</span> : null}
          <small>1h</small>
        </div>
        {mark && hour?.length ? (
          <Tape rows={hour} mark={mark} side={side} dist={dist} onChange={move} />
        ) : (
          <div className="ft-loading">Reading {coin} prices…</div>
        )}
        <div className="ft-fields">
          <label>
            Risk $
            <input
              aria-label="Risk in dollars"
              inputMode="decimal"
              value={risk}
              onChange={(e) => set(e.target.value)}
              onBlur={() => {
                if (!good) set(null);
              }}
            />
          </label>
          <label>
            Stop{' '}
            <input
              type="number"
              aria-label="Stop distance in percent"
              inputMode="decimal"
              min=".2"
              max="7"
              step=".1"
              value={dist}
              onChange={(e) => {
                const x = e.target.valueAsNumber;
                if (x >= 0.2 && x <= 7) move(x);
              }}
            />
            %
          </label>
          <input
            type="range"
            aria-label="Move the stop"
            min={0.2}
            max={7}
            step={0.1}
            value={dist}
            onChange={(e) => move(e.target.valueAsNumber)}
          />
          <span>{priced(m, stop)}</span>
        </div>
      </div>
      <div className="ft-result">
        <div className="ft-figures">
          <span>
            Size<b>{read?.size ? many(read.size, 9) + ' ' + coin : '–'}</b>
          </span>
          <span>
            Stop · worst entry<b className={tone(atStop(read))}>{cash(atStop(read), true)}</b>
          </span>
          <span>
            Fee<b>{cash(read?.fee)}</b>
          </span>
        </div>
        <p>
          {!good ? (
            'Enter your risk in dollars.'
          ) : issue ? (
            issue.words
          ) : count?.of ? (
            <>
              {coin} {side === 'long' ? 'fell' : 'rose'} {dist}% from the day’s open on{' '}
              <b>
                {count.hits} of the last {count.of} days.
              </b>
            </>
          ) : (
            'Reading past moves…'
          )}
        </p>
        <button type="button" className="ft-query" disabled={!good} onClick={() => showLine(plug, query)}>
          <span>{good ? query : 'Enter an amount'}</span>
          <b>Preview ↗</b>
        </button>
      </div>
    </div>
  );
}
