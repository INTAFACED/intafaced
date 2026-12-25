import { useId, useState, type CSSProperties, type PointerEvent } from 'react';
import type { Dec, Market } from '../../../plug';
import { ifClosed } from '../../../base/at-price';
import { cmp, isDec, toPixel } from '../../../base/dec';
import { cash, Pair, price, tone, useFeed, usePlug, useShell, val } from '../core';
import { PriceStudy, usePricePoint } from './PriceStudy';
import { coverage } from '../protection';
import { shifted, type Plan } from './plan';

/** Ask the account at each price. It can hit a stop or liquidation on the way there. The whole trade counts, as in the review and beside the size. */
function atPrice(t: Plan, id: string, value: Dec) {
  if (t.pos?.guardsRead === 'unknown' || t.pos?.guardsRead === 'old') return undefined;
  const r = t.p.whatIf({ [id]: value }).positions.find((r) => r.market === id);
  return r && { ...r, profit: ifClosed(r) };
}
export function AtLevels({ m, t }: { m: Market; t: Plan }) {
  const study = usePricePoint();
  const { at } = useShell(),
    orders = useFeed(usePlug().orders),
    pos = t.pos;
  const [expanded, expand] = useState(false),
    readOnly = t.p.mode === 'watching';
  const rows: { key: string; name: string; value: Dec; profit?: Dec | null; result?: string; scenario?: boolean }[] = [];
  const seenKeys = new Map<string, number>();
  function point(name: string, value?: Dec | null, profit?: Dec | null, scenario = false) {
    if (!value || rows.some((r) => cmp(r.value, value) === 0)) return;
    const result = pos && profit === undefined ? atPrice(t, m.id, value) : null;
    const n = seenKeys.get(name) ?? 0;
    seenKeys.set(name, n + 1);
    rows.push({
      key: n ? `${name}#${n}` : name,
      name,
      value,
      profit: profit ?? result?.profit,
      result: result?.ends ?? undefined,
      scenario,
    });
  }
  if (pos) {
    const stop = coverage(pos),
      target = coverage(pos, 'target');
    if (target.full) point('Target', target.trigger);
    if (stop.full) point('Stop', stop.trigger);
    point('Entry', pos.entry);
    point('Break-even', pos.breakEven);
    point('24h high', t.quote?.high24h);
    point('24h low', t.quote?.low24h);
    point('Liquidation', pos.liquidation);
  } else if (t.draft?.do === 'open') {
    if (t.draft.stop !== 'none') point('Draft stop', t.draft.stop, t.preview?.ifStop);
    if (t.draft.target !== 'none') point('Draft target', t.draft.target, t.preview?.ifTarget);
  }
  if (t.kind === 'limit' && t.draft) point('Draft', t.ref);
  point('Mark', t.quote?.mark);
  for (const o of val(orders) ?? [])
    if (o.market === m.id && o.kind === 'limit' && !o.waitsFor) point(o.side === 'buy' ? 'Buy limit' : 'Sell limit', o.price);
  if (!pos) {
    point('Last', t.quote?.last);
    point('Index', t.quote?.index);
    point('24h high', t.quote?.high24h);
    point('Ask', t.quote?.ask);
    point('Bid', t.quote?.bid);
    point('24h low', t.quote?.low24h);
    const mark = t.quote?.mark;
    if (mark && t.draft?.do === 'open' && t.preview?.price) {
      // These are alternative exit prices, not a prediction beyond the chosen stop.
      for (const factor of ['1.05', '1.025', '1.01', '0.99', '0.975', '0.95']) {
        const value = shifted(m, mark, factor);
        if (rows.some((r) => cmp(r.value, value) === 0)) continue;
        if (past(t, value, t.draft.stop) || past(t, value, t.draft.target)) continue;
        const profit = returnsAt(m, t, value)[1];
        if (profit != null) point((+factor > 1 ? '+' : '−') + Math.abs(Math.round((+factor - 1) * 1000) / 10) + '%', value, profit, true);
      }
    }
  }
  // Compact tickets keep as many useful rows as they can show in full.
  const first = rows.filter((r) => r.profit != null);
  if (!rows.length || (readOnly && !first.length)) return null;
  return (
    <div
      className={'levels ladderStudy' + (expanded ? ' expanded' : '')}
      style={{ '--visible-levels': Math.min(5, first.length) } as CSSProperties}
      onPointerOver={study.show}
      onPointerLeave={study.clear}
      onFocus={study.show}
      onBlur={study.clear}
      onScroll={study.clear}
    >
      {study.point && <PriceStudy point={study.point} m={m} />}
      <Pair
        name={
          <>
            <b className="studyTitle">At each level</b>
            <button className="studyToggle" type="button" aria-expanded={expanded} onClick={() => expand(!expanded)}>
              At each level {expanded ? '−' : '+'}
            </button>
          </>
        }
      >
        <small>
          {pos ? (+(pos.taken ?? 0) ? 'Whole trade, closed there' : 'If closed there') : readOnly ? 'Market' : 'Try exit · net'}
        </small>
      </Pair>
      {rows
        .sort((a, b) => cmp(b.value, a.value))
        .map((r) => (
          <button
            type="button"
            key={r.key}
            data-price={r.value}
            data-rank={first.indexOf(r) + 1}
            title={
              r.name === 'Break-even'
                ? 'Open profit here covers fees, funding and prior fills'
                : r.result
                  ? 'Estimated result at ' + r.result
                  : undefined
            }
            className={r.scenario ? 'rangeCase' : ''}
            disabled={readOnly}
            onClick={() => at(r.value, m.id)}
          >
            <span>{r.name === 'Break-even' ? 'Costs covered' : r.name}</span>
            <span>{price(r.value, m)}</span>
            <span className={tone(r.profit)}>{r.profit != null ? cash(r.profit, true) : pos ? 'Unknown' : ''}</span>
          </button>
        ))}
      {pos ? (
        <small>Includes exits along the way</small>
      ) : rows.some((r) => r.scenario) ? (
        <small>Alternative exits, after fees</small>
      ) : null}
    </div>
  );
}
const past = (t: Plan, price: Dec, exit: string | undefined) =>
  !!exit && isDec(exit) && !!t.preview?.price && (cmp(exit, t.preview.price) < 0 ? cmp(price, exit) <= 0 : cmp(price, exit) >= 0);
function returnsAt(m: Market, t: Plan, price: Dec) {
  const was = t.pos ? atPrice(t, m.id, price)?.profit : null;
  if (
    t.draft?.do !== 'open' ||
    !t.preview?.size ||
    !t.preview.price ||
    t.preview.effect === 'turns' ||
    t.preview.effect === 'shrinks' ||
    t.preview.effect === 'closes'
  )
    return [was, null] as const;
  const loss = cmp(price, t.preview.price) < 0 === (t.side === 'long');
  // Past its own stop or target the trade is over: from there on it makes what it made there.
  const exit = loss ? t.draft.stop : t.draft.target;
  if (past(t, price, exit)) return [was, loss ? t.preview.ifStop : t.preview.ifTarget] as const;
  const trial = t.p.preview({
    ...t.draft,
    size: { in: 'base', amount: t.preview.size },
    stop: loss ? price : 'none',
    target: loss ? 'none' : price,
  });
  // Too little money for the order is said once, over the button; what it would make at each price stays true.
  const poor = t.preview.problems.some((x) => x.weight === 'stops');
  return [was, !poor && trial.problems.some((x) => x.weight === 'stops') ? null : loss ? trial.ifStop : trial.ifTarget] as const;
}
/** The desk can draw straight lines between exits. At the cursor it always
 * asks the engine again, including any stop or target on the way. */
export function Profile({ m, t }: { m: Market; t: Plan }) {
  const gradient = useId(),
    [step, change] = useState(-50);
  const select = (n: number) => change(Math.max(-50, Math.min(50, n)));
  const position = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    select(Math.round(((e.clientX - rect.left) * 100) / rect.width) - 50);
  };
  const mark = t.quote?.mark;
  if (!mark || m.kind === 'spot') return null;
  const low = shifted(m, mark, '0.95'),
    high = shifted(m, mark, '1.05');
  if (cmp(low, high) >= 0) return null;
  const left = returnsAt(m, t, low),
    right = returnsAt(m, t, high);
  const draft = left[1] != null && right[1] != null,
    current = left[0] != null && right[0] != null;
  if (!draft && !current) return null;
  const range = Math.max(0.001, ...[...left, ...right].map((x) => Math.abs(+(x ?? '0'))));
  const y = (x: Dec | null | undefined) => 50 - (+(x ?? '0') * 44) / range;
  const index = draft ? 1 : 0;
  const x = (value: Dec) => ((toPixel(value) - toPixel(low)) * 260) / (toPixel(high) - toPixel(low));
  const checkpoints =
    t.pos && current
      ? [coverage(t.pos).trigger, coverage(t.pos, 'target').trigger, t.pos.liquidation]
          .filter((v): v is Dec => !!v && cmp(v, low) > 0 && cmp(v, high) < 0)
          .sort(cmp)
          .flatMap((value) => {
            const result = atPrice(t, m.id, value);
            return result?.ends ? ['L' + x(value) + ' ' + y(result.profit)] : [];
          })
      : [];
  const existing = 'M0 ' + y(left[0]) + checkpoints.join('') + 'L260 ' + y(right[0]);
  const own =
    draft && t.draft?.do === 'open'
      ? [t.draft.stop, t.draft.target]
          .filter((v): v is Dec => !!v && isDec(v) && cmp(v, low) > 0 && cmp(v, high) < 0)
          .sort(cmp)
          .map((v) => 'L' + x(v) + ' ' + y(returnsAt(m, t, v)[1]))
      : [];
  const line = draft ? 'M0 ' + y(left[1]) + own.join('') + 'L260 ' + y(right[1]) : existing;
  const level = shifted(m, mark, ((1000 + step) / 1000).toFixed(3));
  const chosen = step === -50 ? left : step === 50 ? right : returnsAt(m, t, level);
  const location = Math.max(3, Math.min(257, x(level)));
  const shift = (step < 0 ? '−' : step > 0 ? '+' : '') + Math.abs(step / 10) + '%';
  return (
    <div className="profile">
      <Pair name={<b>Position at price</b>}>
        <button type="button" onClick={() => change(step > 0 ? -50 : 50)}>
          {shift} ⇄
        </button>
      </Pair>
      {current && (
        <Pair name="Current exits">
          <span className={tone(chosen[0])}>{cash(chosen[0], true)}</span>
        </Pair>
      )}
      {draft && (
        <Pair name="With this order">
          <span className={tone(chosen[1])}>{cash(chosen[1], true)}</span>
        </Pair>
      )}
      <svg
        viewBox="0 0 260 100"
        preserveAspectRatio="none"
        role="slider"
        tabIndex={0}
        aria-label="Price change"
        aria-valuemin={-5}
        aria-valuemax={5}
        aria-valuenow={step / 10}
        aria-valuetext={shift + ' at ' + price(level, m) + ', estimated ' + cash(chosen[index], true)}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          position(e);
        }}
        onPointerMove={(e) => {
          if (e.pointerType === 'mouse' || e.buttons) position(e);
        }}
        onWheel={(e) => {
          if (e.currentTarget.matches(':focus') && !e.ctrlKey && !e.metaKey) select(step - Math.sign(e.deltaY) * (e.shiftKey ? 10 : 1));
        }}
        onKeyDown={(e) => {
          const by = e.shiftKey ? 10 : 1;
          const next = (
            { ArrowRight: step + by, ArrowUp: step + by, ArrowLeft: step - by, ArrowDown: step - by, Home: -50, End: 50 } as Record<
              string,
              number
            >
          )[e.key];
          if (next != null) {
            e.preventDefault();
            e.stopPropagation();
            select(next);
          }
        }}
      >
        <defs>
          <linearGradient id={gradient} x2="0" y2="100" gradientUnits="userSpaceOnUse">
            <stop stopColor="var(--up)" />
            <stop offset=".495" stopColor="var(--up)" />
            <stop offset=".5" stopColor="var(--down)" />
            <stop offset="1" stopColor="var(--down)" />
          </linearGradient>
        </defs>
        <path d="M0 50H260M130 0V100" stroke="var(--edge)" vectorEffect="non-scaling-stroke" />
        {current && draft && <path d={existing} fill="none" stroke="var(--text)" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />}
        <path d={line + 'V50H0Z'} fill={'url(#' + gradient + ')'} opacity=".14" />
        <path d={line} fill="none" stroke={'url(#' + gradient + ')'} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
        {Math.abs(step) !== 50 && (
          <path d={'M' + location + ' 0V100'} stroke="var(--control)" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />
        )}
        {chosen[index] != null && (
          <path
            d={`M${location} ${y(chosen[index])}h.001`}
            stroke="var(--fg)"
            strokeWidth="6"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      <div className="spread">
        <button type="button" aria-pressed={step === -50} onClick={() => change(-50)}>
          −5%
        </button>
        <button type="button" onClick={() => change(0)} title="Return to mark">
          {Math.abs(step) === 50 ? 'Mark' : price(level, m)}
        </button>
        <button type="button" aria-pressed={step === 50} onClick={() => change(50)}>
          +5%
        </button>
      </div>
    </div>
  );
}
