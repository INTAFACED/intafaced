import { CALCULATOR } from './words.ts';
import { Percent } from './percent.tsx';
import { Candles } from '../glass/candles.tsx';
import { PhoneCandles } from '../phone/candles.tsx';
import { Finger } from '../phone/finger.tsx';
import type { Mark } from '../columns/chart.tsx';
/** Move the stop and the size changes underneath it. Size, loss and fee all come from search's own order preview. */
import { useEffect, useMemo, useReducer, useRef, useState, type PointerEvent } from 'react';
import { behindEnd } from '../../base/cover.ts';
import { abs, add, cmp, div, mul, round, sub, toPixel, toStep } from '../../base/dec.ts';
import { hereOf } from '../../base/total.ts';
import { atStop } from '../../base/exits.ts';
import { stopCap, stopFormLabel, stopNoun } from '../../base/stop-words.ts';
import type { Candle, MarketId, Plug, Position, Side } from '../../plug.ts';
import { useLive } from '../../base/use-live.ts';
import { Face, useKnown, useMarket, useOpen, usePlug } from '../columns/kit.tsx';
import { cash, many, pct, priced, tone } from '../columns/figure.ts';
import { makes } from '../columns/cents.ts';
import { costs } from '../columns/cents-of.ts';
import { useLong } from '../columns/fresh.tsx';
import { idOf } from '../columns/trail.ts';
import { useAmount } from '../columns/which-number.tsx';
import { reached } from '../desk/chart/noise.ts';
import { amount, showLine, riskDollars } from './entry.ts';

const grip = () => {};
const options = ['BTC', 'ETH', 'SOL'];
export function Choose({ coin, change }: { coin: string; change: (coin: string) => void }) {
  return (
    <div className="ft-switch" aria-label="Market">
      {options.map((b) => (
        <button type="button" key={b} aria-pressed={coin === b} onClick={() => change(b)}>
          {b}
        </button>
      ))}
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
          <span>
            {stopCap(side)} · {dist}%
          </span>
        </i>
      ) : null}
    </div>
  );
}

/** What somebody set here. Home takes this part away while the search shows an order, and it comes back as they left it, for the same person only. */
interface Picked {
  coin: string;
  side: Side;
  dist: number;
  /** What they typed as their risk. Null: the share of the balance that we propose. */ own: string | null;
}
const picks = new WeakMap<Plug, { name: string | null; picked: Picked }>();
function usePicked(plug: Plug, begin: Picked): [Picked, (some: Partial<Picked>) => void] {
  const name = useKnown(plug.who)?.name ?? null;
  const [, again] = useReducer((n: number) => n + 1, 0);
  const kept = picks.get(plug),
    picked = kept?.name === name ? kept.picked : begin;
  const set = (some: Partial<Picked>) => {
    const now = picks.get(plug);
    picks.set(plug, { name, picked: { ...(now?.name === name ? now.picked : begin), ...some } });
    again();
  };
  return [picked, set];
}

export function Risk({ first = 'ETH', initial = 'long' }: { first?: string; initial?: Side }) {
  const plug = usePlug(),
    [{ coin, side, dist, own }, pick] = usePicked(plug, { coin: first, side: initial, dist: 2, own: null });
  const select = (to: string) => pick({ coin: to }),
    flip = (to: Side) => pick({ side: to }),
    move = (to: number) => pick({ dist: to }),
    set = (to: string | null) => pick({ own: to });
  const market: MarketId = coin + '-PERP',
    m = useMarket(market);
  const quote = useLive(plug.quote(market)),
    account = useLive(plug.account);
  const day = useKnown(useMemo(() => plug.candles(market, '1d'), [market, plug])),
    hour = useKnown(useMemo(() => plug.candles(market, '1h'), [market, plug]));
  const start = 'value' in account ? riskDollars(hereOf(account.value)) : null;
  const risk = own ?? start ?? '';
  const good = amount(risk),
    much = useAmount(risk, set);
  const query = side + ' ' + coin + ' risk $' + risk + ' stop ' + dist + '%';
  const typed = query.replace(
    risk,
    risk.replace(/^\d+/, (whole) => whole.replace(/\B(?=(\d{3})+$)/g, ',')),
  );
  const input = good && m && quote.is === 'known' ? plug.say(query, market) : null;
  const draft = input?.draft;
  const can = draft?.do === 'open' && draft.market === market && draft.side === side && draft.size.in === 'risk' && draft.stop !== 'none';
  const read = can ? plug.preview(draft) : null;
  const stop = can ? draft.stop : null,
    mark = quote.is === 'known' ? quote.value.mark : null;
  const count = day ? reached(day, '1d', side === 'long' ? 'down' : 'up', dist / 100, Date.now()) : null;
  const issue = input?.problems.find((p) => p.weight === 'stops') ?? read?.problems.find((p) => p.weight === 'stops');
  // What is only on its way takes no line that leaves again a moment later and moves what is below. A long wait is said.
  const waiting = !!issue?.reading,
    long = useLong(waiting);
  return (
    <div className="ft-risk">
      <div className="ft-row">
        <h2>{CALCULATOR}</h2>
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
              {...much.field}
              onBlur={() => {
                much.field.onBlur();
                if (!good && !much.asks) set(null);
              }}
            />
          </label>
          {much.which}
          <span>
            {stopFormLabel(side)} <Percent label={`${stopCap(side)} distance in percent`} value={dist} change={move} min={0.2} max={7} />
          </span>
          <small className="ft-hint">Drag the {stopNoun(side)}</small>
          <span>{priced(m, stop)}</span>
        </div>
      </div>
      <div className="ft-result">
        <div className="ft-figures" aria-busy={waiting || undefined}>
          <span>
            Size<b>{read?.size ? many(read.size, 9) + ' ' + coin : '–'}</b>
          </span>
          <span>
            {stopCap(side)} · worst entry<b className={tone(atStop(read))}>{makes(atStop(read))}</b>
          </span>
          <span>
            Fee<b>{costs(read?.fee)}</b>
          </span>
        </div>
        <p>
          {count?.of ? (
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
        <small role="status">
          {!good ? (own === null ? 'Reading your balance…' : 'Enter your risk in dollars.') : waiting && !long ? null : issue?.words}
        </small>
        <button type="button" className="ft-query" disabled={!good} onClick={() => showLine(plug, query)}>
          <span>{good ? typed : own === null ? 'Reading your balance…' : 'Enter an amount'}</span>
          <b>View order ↗</b>
        </button>
      </div>
    </div>
  );
}

/** The trade is already open. Changing its hypothetical exit must never resize it or open a fresh one. */
export function Stop({ source, trade, phone, updating }: { source: Plug; trade: Position; phone: boolean; updating: boolean }) {
  const plug = usePlug(),
    open = useOpen(),
    m = useMarket(trade.market);
  const candles = useKnown(useMemo(() => plug.candles(trade.market, '1h'), [plug, trade.market]));
  const [distance, move] = useState(2);
  const chart = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = chart.current;
    if (node?.closest('.ph')) node.scrollIntoView({ block: 'center', behavior: 'instant' });
  }, []);
  const side = trade.side,
    mark = trade.mark,
    down = side === 'long';
  const fraction = mul(distance.toString(), '0.01', 'half-up');
  const level = mul(mark, down ? sub('1', fraction) : add('1', fraction), 'half-up');
  const [exact, place] = useState<string | null>(null);
  const stop = exact ?? (m ? toStep(level, m.priceStep(level), 'half-up') : null);
  // Dragging pins a price. Its distance from the mark changes with the market.
  const shown =
    exact && cmp(mark, '0') > 0
      ? Number(round(div(mul(abs(sub(exact, mark)), '100', 'half-up'), mark, 'half-up'), 1, 'half-up'))
      : distance;
  const valid = stop && cmp(stop, '0') > 0 && (down ? cmp(stop, mark) < 0 : cmp(stop, mark) > 0);
  // While the newest prices are away it stands on the last ones, and only the way on to the form waits.
  const late = useLong(updating);
  const scenario = valid ? source.whatIf({ [trade.market]: stop }) : null;
  const result = scenario?.positions.find((p) => p.market === trade.market);
  const before =
    result?.ends === 'liquidation' || (stop && trade.liquidation && behindEnd(down ? 'long' : 'short', stop, trade.liquidation));
  const symbol = m?.base ?? trade.market;
  const drag = (v: string) => {
    if (!m || cmp(v, '0') <= 0 || (down ? cmp(v, mark) >= 0 : cmp(v, mark) <= 0)) return;
    const level = toStep(v, m.priceStep(v), 'half-up');
    if (cmp(level, '0') <= 0 || (down ? cmp(level, mark) >= 0 : cmp(level, mark) <= 0)) return;
    place(level);
  };
  const notSetLabel = `${stopCap(side)}, not set yet`;
  const lines: Mark[] = [
    { kind: 'entry', word: 'Entry', price: trade.entry },
    ...(stop ? [{ kind: 'new' as const, word: notSetLabel, price: stop }] : []),
  ];
  return (
    <div ref={chart} className="ft-stop-edit">
      <div className="ft-row">
        <small>
          {many(trade.size, 10)} {symbol} · {phone ? '1D' : '1h'}
        </small>
        <small>Mark {priced(m, mark)}</small>
      </div>
      {candles?.length && cmp(mark, '0') > 0 && stop ? (
        phone ? (
          <Finger m={m} marks={lines} drag={drag} point={drag} says={cash(scenario?.change, true)}>
            <PhoneCandles market={trade.market} m={m} span="1D" marks={lines} height={167} drag={grip} />
          </Finger>
        ) : (
          <div className="ft-candles">
            <Candles
              market={trade.market}
              m={m}
              span="1W"
              length="1h"
              lines={[
                { id: 'entry', kind: 'entry', word: 'Entry', price: trade.entry },
                { id: 'stop', kind: 'stop', word: notSetLabel, price: stop, bright: true, drag, drop: drag },
              ]}
              press={drag}
            />
          </div>
        )
      ) : (
        <p>Reading {symbol} prices…</p>
      )}
      <div className="ft-row">
        <b>
          {stopFormLabel(side)} {priced(m, stop)}
        </b>
        <small>Drag the line</small>
        <Percent
          label={`${stopCap(side)} distance in percent`}
          value={shown}
          change={(n) => {
            place(null);
            move(n);
          }}
          min={0.1}
          max={99}
        />
      </div>
      <div role="status">
        {before ? (
          <p>Liquidation could come before this {stopNoun(side)}.</p>
        ) : result ? (
          <>
            {scenario?.change !== undefined ? (
              <div className="ft-row">
                <span>{updating ? 'From the last price · before fees' : 'From now · before fees'}</span>
                <b className={tone(scenario.change)}>{makes(scenario.change)}</b>
              </div>
            ) : null}
            <div className="ft-row">
              <small>From entry · before fees</small>
              <span>{makes(result.profit)}</span>
            </div>
          </>
        ) : (
          <small>Waiting for a valid {stopNoun(side)} price.</small>
        )}
      </div>
      {source === plug ? (
        <button
          type="button"
          className="press"
          disabled={updating || !result || !!before || !valid}
          onClick={() => {
            if (stop && result && !before)
              open('', { k: 'exit', market: trade.market, id: idOf(plug, trade.market), what: 'stop', at: stop });
          }}
        >
          {late ? 'Needs a fresh price' : `Open ${stopNoun(side)} form`}
        </button>
      ) : (
        <small>Only a look. No order is placed.</small>
      )}
    </div>
  );
}
