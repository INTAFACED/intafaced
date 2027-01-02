/**
 * "Read my trading": what somebody's own account tells them, one sentence under the other. A press on a sentence shows what it rests on: its
 * figures, how it was counted, and its largest trades. The sentences and the sums come from the engine (`plug.reading`); nothing is counted here.
 */
import { createContext, useContext, useLayoutEffect, useRef, useState, type JSX, type KeyboardEvent } from 'react';
import { cmp, toPixel } from '../../base/dec.ts';
import { NOT_YET } from '../../base/known.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Known, Plug, Position, Trade } from '../../plug.ts';
import type { Figure, Finding } from '../../plug/reading.ts';
import { day, everyTrade, long, useKnown, useMarket, usePlug } from '../columns/kit.tsx';
import { cash, many, pct, priced, tone } from '../columns/figure.ts';
import { baseOf, coinOf, idOf, known, type Page } from '../columns/trail.ts';
import { useWhy } from '../columns/state.tsx';
import { coverAll, currentPosition } from '../../base/cover.ts';

const SAYS =
  /^((please )?(read|check|analy[sz]e|review|look at|go through)( me)?( my| all my| the)? (trading|trades|account|trading history|history|past trades)|how (do|did|am) i trad(e|ing)|what (do|does|can) my (trading|trades|account|history)( all)? (say|tell|show)( you| me)?( about me)?|what (do|can) you (see|say|tell)( me)? (in|about) my (trading|trades|account|history)|tell me (something )?about my (trading|trades)|my reading)$/;
export const readsTrading = (text: string): boolean =>
  SAYS.test(
    text
      .trim()
      .toLowerCase()
      .replace(/[?!.\s]+$/, ''),
  );

/** Opens a page and closes the line it was asked in. */
export const GoIs = createContext<((page: Page) => void) | null>(null);

const LARGEST = 5;
const plural = (n: Dec, what: string): string => `${many(n, 0)} ${what}${n === '1' ? '' : 's'}`;
function Amount({ f }: { f: Figure }): JSX.Element {
  const m = useMarket(f.market);
  switch (f.in) {
    case 'USDC':
      return <strong className={tone(f.amount)}>{cash(f.amount, true)}</strong>;
    case 'price':
      return <strong>{priced(m, f.amount)}</strong>;
    case 'share':
      return <strong>{pct(f.amount, cmp(f.amount.replace('-', ''), '0.01') < 0 ? 3 : 1, false)}</strong>;
    case 'minutes':
      return <strong>{long(toPixel(f.amount) * 60_000)}</strong>;
    case 'trades':
      return <strong>{plural(f.amount, 'trade')}</strong>;
    case 'fills':
      return <strong>{plural(f.amount, 'fill')}</strong>;
    case 'days':
      return <strong>{plural(f.amount, 'day')}</strong>;
  }
}
/** Where a sentence leads, when there is a page for it here. */
function pageOf(plug: Plug, one: Finding, positions: Known<readonly Position[]>): Page | null {
  const to = one.opens;
  switch (to.to) {
    case 'stop': {
      const p = currentPosition(positions, to.market),
        price = one.id === 'part stop' && one.figures.find((f) => f.in === 'price' && f.market === to.market)?.amount,
        all = price && p?.stop && cmp(price, p.stop.trigger) === 0 && coverAll(p);
      if (all) return { k: 'sure', draft: all };
      return { k: 'exit', id: idOf(plug, to.market), market: to.market, what: 'stop' };
    }
    case 'walk':
    case 'break even':
      return coinOf(plug, to.market);
    case 'what if':
      return to.market ? coinOf(plug, to.market) : null;
    case 'trade': {
      // only the newest lines have a page of their own
      const line = known(plug.money?.activity({ what: 'all' }).read())?.lines.find((x) => x.trade === to.id);
      return line ? { k: 'line', id: line.id } : null;
    }
    case 'activity':
    case 'rule':
      return null;
  }
}
const SEE: Partial<Record<Finding['opens']['to'], string>> = { walk: 'Open it', 'what if': 'Open it', 'break even': 'Open it' };

function Rests({ one, trades }: { one: Finding; trades: ReadonlyMap<string, Trade> }): JSX.Element {
  const plug = usePlug(),
    go = useContext(GoIs),
    page = pageOf(plug, one, useLive(one.opens.to === 'stop' ? plug.positions : NOT_YET)),
    its = one.trades.flatMap((id) => trades.get(id) ?? []),
    size = (t: Trade): Dec => t.result.replace('-', ''),
    // of one trade the figures above say everything already
    top = its.length > 1 ? [...its].sort((a, b) => cmp(size(b), size(a))).slice(0, LARGEST) : [];
  return (
    <div className="r-rests">
      {one.figures.map((f) => (
        <p key={f.name}>
          <span>{f.name}</span>
          <i />
          <Amount f={f} />
        </p>
      ))}
      {top.length ? <h5>{its.length > top.length ? `The largest of ${many(String(its.length), 0)} trades` : 'Its trades'}</h5> : null}
      {top.map((t) => (
        <p key={t.id}>
          <span>
            {baseOf(plug, t.market)} {t.side}, {day(t.closedAt)}
          </span>
          <i />
          <strong className={tone(t.result)}>{cash(t.result, true)}</strong>
        </p>
      ))}
      <small>{one.how}</small>
      {page && go ? (
        <button type="button" className="r-go" onPointerDown={(e) => e.preventDefault()} onClick={() => go(page)}>
          {one.id === 'part stop' && page.k === 'exit' ? 'Check the stop' : (SEE[one.opens.to] ?? one.press)}
        </button>
      ) : null}
    </div>
  );
}

const keyOf = (one: Finding): string => `${one.id} ${one.market ?? ''}`;
export function ReadSum(): JSX.Element {
  const plug = usePlug(),
    r = useKnown(plug.reading),
    why = useWhy('Your trades', plug.reading),
    trades = useKnown(everyTrade(plug)),
    [on, turn] = useState<string | null>(null),
    [whole, all] = useState(false),
    by = new Map((trades ?? []).map((t) => [t.id, t]));
  const back = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    document.querySelector<HTMLInputElement>('.palette input, .dock input')?.focus();
  };
  // On the phone an answer grows up from the line and shows its end. This one is read from its beginning.
  const box = useRef<HTMLDivElement>(null),
    lines = r?.best.length ?? 0;
  useLayoutEffect(() => {
    box.current?.closest('.ph .found')?.scrollTo({ top: -1e6 });
  }, [lines]);
  const best = r?.best ?? [],
    rest = (r?.all ?? []).filter((x) => !best.some((y) => keyOf(y) === keyOf(x)));
  return (
    <div className="a-told a-read" ref={box} onKeyDown={back}>
      {(whole ? [...best, ...rest] : best).map((one) => {
        const key = keyOf(one),
          open = on === key;
        return (
          <div key={key} className={open ? 'on' : undefined}>
            <button type="button" aria-expanded={open} onPointerDown={(e) => e.preventDefault()} onClick={() => turn(open ? null : key)}>
              {one.words}
            </button>
            {open ? <Rests one={one} trades={by} /> : null}
          </div>
        );
      })}
      {rest.length && !whole ? (
        <button type="button" className="r-go" onPointerDown={(e) => e.preventDefault()} onClick={() => all(true)}>
          Show {rest.length} more
        </button>
      ) : null}
      <small>
        {!r
          ? why
          : r.past.state === 'reading'
            ? 'Loading positions…'
            : r.past.state === 'read'
              ? `From ${r.past.words}, fees and funding inside.${r.best.length ? '' : ' Nothing in them stands out clearly enough to say.'}`
              : r.past.words}
      </small>
    </div>
  );
}
