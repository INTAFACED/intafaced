/**
 * Where an alert on an indicator, a drawn line or the market's own figures is chosen, on the desk, on the Mac and on the phone. It says what the condition
 * is worth now and how often it would have rung, worked out as the service works it out.
 */
import { useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { isCondition, studyOf } from '@intafaced/conditions';
import { goesSays } from '../../base/alerts.ts';
import { useLive, useNow } from '../../base/use-live.ts';
import { still } from '../../base/known.ts';
import type { Candle, Known, Market, Plug } from '../../plug.ts';
import type { Alert } from '../../plug/markets.ts';
import type { WaitLook } from '../../plug/waits.ts';
import { whileAway } from '../../base/waits.ts';
import { onPrice } from '../../base/conditions.ts';
import { useAmount } from '../columns/which-number.tsx';
import {
  against,
  askOf,
  begin,
  compareWith,
  follow,
  FOLLOWS,
  keyOf,
  linesOf,
  onlyReached,
  onStudy,
  saysOf,
  sinceOf,
  unitOf,
  WATCH_FRAMES,
  watchOf,
  whenOf,
  worth,
  would,
  written,
  wrongIn,
  type Draft,
  type WatchSide,
} from './draft.ts';
import './condition.css';

const NONE: readonly Candle[] = [];
const NO_CANDLES = still<readonly Candle[]>({ is: 'known', value: [], at: 0 });
const told = <T,>(one: Known<T>): T | null => (one.is === 'known' || one.is === 'old' ? one.value : null);

function Select({
  label,
  value,
  change,
  children,
}: {
  label: string;
  value: string;
  change: (v: string) => void;
  children: ReactNode;
}): JSX.Element {
  return (
    <span className="cond-select">
      <select aria-label={label} value={value} onChange={(e) => change(e.target.value)}>
        {children}
      </select>
      <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden>
        <path d="m5 9 7 7 7-7" />
      </svg>
    </span>
  );
}
function Either<T extends string>({
  label,
  value,
  of,
  change,
}: {
  label: string;
  value: T;
  of: readonly (readonly [T, string])[];
  change: (v: T) => void;
}): JSX.Element {
  return (
    <div className="cond-either" role="group" aria-label={label}>
      {of.map(([key, name]) => (
        <button type="button" key={key} aria-pressed={key === value} onClick={() => change(key)}>
          {name}
        </button>
      ))}
    </div>
  );
}
/** A number that is taken as soon as it is one the study can work with, and goes back to that one when somebody leaves it half typed. */
function Num({
  label,
  value,
  fits,
  change,
}: {
  label: string;
  value: number;
  fits: (v: number) => boolean;
  change: (v: number) => void;
}): JSX.Element {
  const [text, type] = useState<string | null>(null);
  return (
    <input
      className="cond-num"
      aria-label={label}
      title={label}
      inputMode="decimal"
      autoComplete="off"
      value={text ?? String(value)}
      onChange={(e) => {
        type(e.target.value);
        const v = Number(e.target.value.replace(',', '.'));
        if (e.target.value.trim() && fits(v)) change(v);
      }}
      onBlur={() => type(null)}
    />
  );
}
/** The numbers of a study, and which of its lines. */
function Study({ side, change }: { side: WatchSide; change: (next: WatchSide) => void }): JSX.Element | null {
  const one = side.is === 'study' ? studyOf(side.id) : undefined;
  if (side.is !== 'study' || !one) return null;
  const lines = linesOf(side);
  return (
    <>
      {one.inputs.map((input, i) =>
        // The start was pressed on the chart, and the average itself has no distance from it.
        input.moment || (one.id === 'avwap' && side.line === 0) ? null : (
          <Num
            key={input.name}
            label={`${one.name}, ${input.name.toLowerCase()}`}
            value={side.set[i] ?? input.first}
            fits={(v) => v >= input.min && v <= input.max && (!!input.step || Number.isInteger(v))}
            change={(v) => change({ ...side, set: one.inputs.map((x, k) => (k === i ? v : (side.set[k] ?? x.first))) })}
          />
        ),
      )}
      {lines.length > 1 ? (
        <Select label={`Which line of ${one.name}`} value={String(side.line)} change={(v) => change({ ...side, line: Number(v) })}>
          {lines.map((x) => (
            <option key={x.line} value={x.line}>
              {x.name}
            </option>
          ))}
        </Select>
      ) : null}
    </>
  );
}

/** The order that gets ready: one line as in Search, what it does, and what nobody should find out later. */
function Then({ act, look, order }: { act: string; look: WaitLook | null; order: (act: string) => void }): JSX.Element {
  const says = useRef<HTMLParagraphElement>(null),
    words = look?.ask ? look.act : look?.problem;
  // In a low box what it does would stand under the buttons.
  // Newer browsers answer with a promise, and React would call that as the clean-up.
  useEffect(() => void says.current?.scrollIntoView?.({ block: 'nearest' }), [words]);
  return (
    <>
      <input
        aria-label="The order"
        placeholder={look?.next[0] ?? 'What to do then'}
        autoComplete="off"
        spellCheck={false}
        maxLength={90}
        value={act}
        onChange={(e) => order(e.target.value)}
      />
      {look?.next.length ? (
        <div className="cond-next">
          {look.next
            .filter((x) => x !== 'tell me')
            .map((x) => (
              <button type="button" key={x} onClick={() => order(x)}>
                {x}
              </button>
            ))}
        </div>
      ) : null}
      {look && (look.ask || act.trim()) ? (
        <p className="cond-says cond-then" ref={says}>
          <b>{look.ask ? capital(look.act) : look.problem}</b>
          {look.ask ? <span>{[look.effect, look.warns, whileAway(look)].filter(Boolean).join(' ')}</span> : null}
        </p>
      ) : null}
    </>
  );
}
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

export interface ConditionProps {
  readonly plug: Plug;
  readonly market: Market;
  /** What it begins with. Another one begins anew. */
  readonly first?: Draft;
  /** Or a study as it stands on a chart of these candles. */
  readonly on?: { readonly id: string; readonly p: readonly number[]; readonly step: string };
  /** The alert that is changed. Without it a new one is set. */
  readonly edits?: Alert;
  readonly done: (alert: Alert) => void;
  /** An order waits for it now. Without this the form only sets alerts. */
  readonly waits?: (words: string) => void;
  readonly close?: () => void;
}
export function Condition({ plug, market, first, on, edits, done, waits, close }: ConditionProps): JSX.Element {
  const [d, set] = useState<Draft>(() => first ?? (on ? onStudy(on, on.step) : begin({ is: 'study', id: 'rsi', set: [14], line: 0 }))),
    [said, say] = useState<string | null>(null),
    [saves, save] = useState(false),
    /** What to do then, as one types it. Null: only tell me. */
    [act, order] = useState<string | null>(null),
    gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);
  const put = (next: Partial<Draft> | Draft): void => {
    set((was) => ({ ...was, ...next }));
    say(null);
  };
  const fact = d.what.is === 'fact',
    yes = isCondition(d.what),
    feed = useMemo(() => (fact ? NO_CANDLES : plug.candles(market.id, d.frame)), [plug, market.id, d.frame, fact]),
    candles = told(useLive<readonly Candle[]>(feed)) ?? NONE,
    quote = told(useLive(useMemo(() => plug.quote(market.id), [plug, market.id]))),
    now = useNow(60_000),
    // A price is read by the one of now, and dollars that can be two amounts are asked. An indicator has numbers of its own.
    isPrice = onPrice(d.what),
    isDollars = d.what.is === 'fact' && d.what.fact === 'interest',
    level = useAmount(d.value, (value) => put({ value }), {
      counts: isPrice ? { near: quote?.mark } : isDollars ? 'dollars' : null,
      words: true,
    }),
    watch = watchOf(d),
    ask = askOf(d, market.id, quote?.mark ?? null),
    reached = onlyReached(d),
    problem = ask && !edits ? (plug.daily?.alerts.look(ask).problem ?? null) : null,
    is = worth(d.what, candles, quote),
    other = d.than.is === 'level' ? null : worth(d.than, candles, quote),
    past = useMemo(() => {
      const asks = watchOf(d);
      return asks && would(asks, candles, now);
    }, [d, candles, now]);
  const orders = !edits && waits && plug.waits && market.kind === 'perp' ? plug.waits : null,
    then = orders && act !== null && watch ? orders.lookAt(watch, act, market.id) : null,
    ready = act === null ? !!ask && !problem : !!then?.ask;
  const letWait = async (): Promise<void> => {
    if (!orders || !then?.ask || saves) return;
    save(true);
    say(null);
    const answer = await orders.make(then.ask).finally(() => save(false));
    if (gone.current) return;
    if ('refused' in answer) say(answer.words);
    else waits?.(`When ${then.words}: ${then.act}. You are asked first.`);
  };
  const go = async (): Promise<void> => {
    if (act !== null) return letWait();
    if (!ask || problem || saves || !plug.daily) return;
    save(true);
    say(null);
    const { market: _market, price: _price, ...change } = ask;
    const { alerts } = plug.daily;
    // One that followed a price and now follows a condition is another alert: the new one stands before the old one goes.
    const other = edits && !!edits.on !== !!ask.on;
    const answer = await (
      edits && !other ? alerts.change(edits.id, ask.on ? change : { ...change, price: ask.price }) : alerts.make(ask)
    ).finally(() => save(false));
    if (other && !('refused' in answer)) void alerts.remove(edits.id);
    if (gone.current) return;
    if ('refused' in answer) say(answer.words);
    else done(answer);
  };
  const ends = watch ? sinceOf(watch) : null;
  const days = past ? Math.max(1, Math.round(past.days)) : 0;
  return (
    <form
      className="cond"
      onSubmit={(e) => {
        e.preventDefault();
        void go();
      }}
    >
      <div className="cond-row">
        <Select label="Alert metric" value={keyOf(d.what)} change={(key) => put(follow(d, key))}>
          {FOLLOWS.map((group) => (
            <optgroup key={group.name} label={group.name}>
              {group.of.map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
        <Study side={d.what} change={(what) => put({ what })} />
      </div>
      {d.what.is === 'own' ? (
        <input
          className="cond-note cond-formula"
          aria-label="Formula"
          data-start
          placeholder="rsi(close, 14) < 30 and close > ema(close, 200)"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          maxLength={400}
          aria-invalid={wrongIn(d.what) !== null || undefined}
          value={d.what.text}
          onChange={(e) => put(written(d, e.target.value))}
        />
      ) : null}
      {yes ? null : (
        <Either
          label="Which way"
          value={d.way}
          of={[
            ['above', 'Goes above'],
            ['below', 'Goes below'],
            ['through', 'Crosses'],
          ]}
          change={(way) => put({ way })}
        />
      )}
      {yes ? null : (
        <div className="cond-row">
          {against(d).length > 1 ? (
            <Select label="What it is held against" value={keyOf(d.than)} change={(key) => put(compareWith(d, key))}>
              {against(d).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </Select>
          ) : null}
          {d.than.is === 'level' ? (
            <label className="cond-level">
              <input
                aria-label="The number"
                data-start
                {...(isPrice || isDollars ? level.field : { value: d.value, onChange: (e) => put({ value: e.target.value }) })}
                inputMode="decimal"
                autoComplete="off"
                placeholder={is ?? ''}
                aria-invalid={(!!d.value.trim() && !watch && !level.asks) || undefined}
              />
              {unitOf(d.what)}
            </label>
          ) : (
            <Study side={d.than} change={(than) => put({ than })} />
          )}
        </div>
      )}
      {!yes && d.than.is === 'level' ? level.which : null}
      {fact ? null : (
        <>
          {reached ? null : (
            <Either label="Timeframe" value={d.frame} of={WATCH_FRAMES.map((x) => [x, x] as const)} change={(frame) => put({ frame })} />
          )}
          <Either
            label="When it counts"
            value={d.on}
            of={[
              ['close', 'When the candle closes'],
              ['touch', 'As soon as it happens'],
            ]}
            change={(on) => put({ on })}
          />
        </>
      )}
      {orders ? (
        <Either
          label="What happens then"
          value={act === null ? 'tell' : 'order'}
          of={[
            ['tell', 'Tell me'],
            ['order', 'Get an order ready'],
          ]}
          change={(x) => {
            order(x === 'tell' ? null : (act ?? ''));
            say(null);
          }}
        />
      ) : null}
      {act === null ? null : <Then act={act} look={then} order={order} />}
      {act === null ? (
        <>
          <Either
            label="How often"
            value={d.again ? 'again' : 'once'}
            of={[
              ['once', 'Once'],
              ['again', 'Every time'],
            ]}
            change={(x) => put({ again: x === 'again' })}
          />
          <input
            className="cond-note"
            aria-label="Your own words"
            placeholder="Your own words"
            autoComplete="off"
            maxLength={200}
            value={d.note}
            onChange={(e) => put({ note: e.target.value })}
          />
        </>
      ) : null}
      <p className="cond-says">
        {watch ? (
          <b>
            {market.base} {goesSays({ watch, says: saysOf(watch) }, true)} {reached ? '' : whenOf(watch)}
          </b>
        ) : (
          <b>
            {d.what.is === 'own' && !d.what.text.trim()
              ? 'Write a formula'
              : (wrongIn(d.what) ??
                (d.than.is === 'level' && !d.value.trim()
                  ? 'Enter a number'
                  : 'That can’t be followed. Choose another number or timeframe.'))}
          </b>
        )}
        <span>
          {is === null ? 'What it is now can’t be read yet.' : `Now ${is}${other === null ? '' : ` against ${other}`}.`}
          {ends ? ` Followed until ${ends}.` : ''}
          {past && !reached
            ? ` ${past.times === 0 ? 'Not once' : past.times === 1 ? 'Once' : `${past.times} times`} on the closes of the last ${days === 1 ? 'day' : `${days} days`}.`
            : ''}
        </span>
      </p>
      {said || (problem && act === null) ? (
        <p className="cond-no" role="alert">
          {said ?? problem}
        </p>
      ) : null}
      <div className="cond-go">
        {close ? (
          <button type="button" onClick={close}>
            Cancel
          </button>
        ) : null}
        <button type="submit" className="go" disabled={!ready || saves}>
          {saves
            ? 'Being saved…'
            : edits
              ? edits.state === 'rang' || edits.state === 'ended'
                ? 'Turn it on again'
                : 'Save'
              : act === null
                ? 'Set the alert'
                : 'Let it wait'}
        </button>
      </div>
    </form>
  );
}
