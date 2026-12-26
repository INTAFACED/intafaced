/** The question of the recorded hour. Four choices under each other, none of them advised, and each one's whole row is the button. */
import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { moved } from '../../../base/at-price';
import { add, cmp, div, isDec, mul, neg, sub } from '../../../base/dec';
import { holds } from '../../../base/recorded-words';
import { stopCap, stopNoun, withA } from '../../../base/stop-words';
import type { Dec, Market, Position } from '../../../plug';
import type { ReplayDecision } from '../../../plug/replay';
import { cash, costs, farOff, price, tone, units, usePlug } from '../core';
import type { RecordedDesk } from './now';
import { lostInThem, theTrades } from '../../replay/receipt';
import { roomOf, roundUp, type Rung } from './steps';
import { Worth, type Way } from './Worth';

type Kind = 'close' | 'stop' | 'third' | 'none';
const KEYS: readonly Kind[] = ['close', 'stop', 'third', 'none'];

/** What it does stands in the row itself, so nobody presses a word they have to guess. */
export function Choice({
  name,
  nth,
  busy,
  off = false,
  chosen,
  take,
  does,
  sum,
  near,
  wrong = false,
  figures,
  children,
}: {
  name: string;
  /** The key that takes it. */
  nth?: number;
  busy: boolean;
  off?: boolean;
  chosen: boolean;
  take: () => void;
  does: ReactNode;
  sum: ReactNode;
  near?: (on: boolean) => void;
  /** What stands there says why it can’t be taken. */
  wrong?: boolean;
  /** So long is the price in its field. */
  figures?: number;
  children?: ReactNode;
}) {
  const said = useId();
  return (
    <div
      className="choice"
      data-chosen={chosen || undefined}
      data-wrong={wrong || undefined}
      style={figures ? ({ '--figures': Math.max(6, figures) } as CSSProperties) : undefined}
      onPointerEnter={() => near?.(true)}
      onPointerLeave={(e) => near?.(e.currentTarget.contains(document.activeElement))}
      onFocus={() => near?.(true)}
      onBlur={() => near?.(false)}
    >
      <button type="button" disabled={busy || off} aria-describedby={said} aria-keyshortcuts={nth ? String(nth) : undefined} onClick={take}>
        {nth && <kbd aria-hidden>{nth}</kbd>}
        <b>{name}</b>
        <span id={said}>
          <span>{does}</span>
          <span>{sum}</span>
        </span>
      </button>
      {children}
    </div>
  );
}

const Sum = ({ of }: { of: Dec | null }) => <i className={tone(of ?? undefined)}>{cash(of, true)}</i>;
/** The price of a stop, on the row that sets it. */
export function StopPick({
  word,
  value,
  off = false,
  fits,
  nudge,
  type,
  typing,
  enter,
}: {
  /** What it is called on this side. */ word: string;
  value: string;
  off?: boolean;
  /** It is a price. */
  fits: boolean;
  nudge: (by: 1 | -1) => void;
  type: (next: string) => void;
  typing: (on: boolean) => void;
  enter: () => void;
}) {
  // The first press takes the whole price, so that whoever types writes a new one and not into the old one. The next press sets the cursor.
  const fresh = useRef(false),
    whole = (el: HTMLInputElement): void => {
      if (document.activeElement === el && el.selectionStart === el.selectionEnd) el.select();
    };
  return (
    <span className="stopPick">
      <button type="button" aria-label={`Lower the ${word}`} disabled={off || !fits} onClick={() => nudge(-1)}>
        −
      </button>
      <input
        aria-label={`Price of the ${word}`}
        inputMode="decimal"
        autoComplete="off"
        value={value}
        disabled={off}
        onFocus={({ currentTarget: el }) => {
          fresh.current = true;
          typing(true);
          // The price loses its zeros and commas now, and the browser would put the cursor behind it.
          requestAnimationFrame(() => whole(el));
        }}
        onClick={({ currentTarget: el }) => {
          if (fresh.current) whole(el);
          fresh.current = false;
        }}
        onBlur={() => typing(false)}
        onChange={(e) => type(e.target.value.replace(/[^\d.]/g, ''))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            enter();
          }
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          nudge(e.key === 'ArrowUp' ? 1 : -1);
        }}
      />
      <button type="button" aria-label={`Raise the ${word}`} disabled={off || !fits} onClick={() => nudge(1)}>
        +
      </button>
    </span>
  );
}

/** One trade: close it, set a stop, turn it round, or nothing. Several: all of them, the one that moves most with a stop or alone, or nothing. */
export function Decide({
  now,
  r,
  m,
  all,
}: {
  now: RecordedDesk;
  r: Position;
  m: Market;
  /** Everything it holds. */ all: readonly Position[];
}) {
  const p = usePlug(),
    [last, choose] = useState<Kind | null>(null),
    [near, weigh] = useState<Kind | null>(null),
    [fault, tell] = useState(''),
    [typing, type] = useState(false);
  const stop = now.stop ?? '',
    valid = isDec(stop) && cmp(stop, '0') > 0,
    long = r.side === 'long',
    many = all.length > 1,
    theirs = now.scenario.source !== 'recorded',
    /** Of a real account it isn't hidden: they came for this very sum. It is the only one then, for what the others come to is what the run shows. */
    lost = lostInThem(now.held),
    said = now.held ? theTrades(now.held, 'these') : '',
    room = useMemo(() => roomOf(now.scenario, r), [now.scenario, r]),
    closes = p.preview({ do: 'close', market: r.market, share: '1', kind: 'market' }),
    everything = many ? p.preview({ do: 'close all' }) : null,
    turns = many ? null : p.preview({ do: 'flip', market: r.market }),
    guards = valid ? p.preview({ do: 'protect', market: r.market, stop, target: 'keep' }) : null,
    wrong = guards?.problems.find((x) => x.weight === 'stops')?.words,
    exit = long ? 'Sells' : 'Buys',
    guard = stopNoun(r.side),
    /** "both" of two, and a number of more. */
    each = all.length === 2 ? 'both' : `all ${all.length}`,
    whole = `${units(r.size)} ${m.base}`,
    brings = everything?.closes?.every((x) => x.brings !== null) ? add('0', ...everything.closes.map((x) => x.brings!)) : null;
  /** What it shows open now. Closing brings that, less the fees and the price step. */
  const open = many ? add('0', ...all.map((o) => o.profit)) : r.profit,
    // All four sums are of everything it holds, so that they can be held against each other.
    rest = sub(open, r.profit),
    together = (one: Dec | null): Dec | null => one && add(one, rest),
    shown = valid && !typing ? price(stop, m) : stop,
    step = roundUp(mul(room, '0.1', 'ceil'), m.priceStep(r.mark));
  const decisions: Record<Kind, ReplayDecision> = {
    close: many ? { kind: 'close_all' } : { kind: 'close', symbol: r.market, share: '1', orderType: 'market', price: null },
    stop: { kind: 'protect', symbol: r.market, stopAction: 'set', stopPrice: stop, targetAction: 'keep', targetPrice: null },
    third: many ? { kind: 'close', symbol: r.market, share: '1', orderType: 'market', price: null } : { kind: 'flip', symbol: r.market },
    none: null,
  };
  const take = (kind: Kind): void => {
    if (now.running || (kind === 'stop' && (!valid || wrong))) return;
    choose(kind);
    tell('');
    void now.decide(decisions[kind]).then((it) => {
      if (!it.ok) tell(it.words);
    });
  };
  const nudge = (by: 1 | -1): void => {
    if (valid) now.askStop(by > 0 ? add(stop, step) : sub(stop, step));
  };
  const key = useEffectEvent((e: KeyboardEvent): void => {
    if (e.defaultPrevented || e.repeat || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable=true], dialog')) return;
    if (document.querySelector('dialog[open], :popover-open, .later.over')) return;
    const kind = KEYS[Number(e.key) - 1];
    if (!kind) return;
    // Everywhere else on the desk these keys do something of their own.
    e.preventDefault();
    e.stopImmediatePropagation();
    take(kind);
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent): void => key(e);
    window.addEventListener('keydown', listen, true);
    return () => window.removeEventListener('keydown', listen, true);
  }, []);
  const weighs = (kind: Kind) => (on: boolean) => {
    weigh((was) => (on ? kind : was === kind ? null : was));
    if (kind === 'stop') now.weigh(on);
  };
  /** The other trades there, where their prices go by the same percent. */
  const beside = (x: Rung): Dec => {
    const by = div(sub(x.price, r.mark), r.mark, 'half-up');
    return all.reduce((sum, o) => (o === r ? sum : add(sum, o.profit, moved(o.side, o.size, '0', mul(o.mark, by, 'half-up')))), '0');
  };
  const closed = closes.earns?.amount ?? null,
    turned = turns?.price && turns.fee !== null ? sub(add(r.profit, moved(r.side, r.size, r.mark, turns.price)), turns.fee) : null,
    ways: readonly Way[] = [
      { name: many ? 'Close all' : 'Close', on: near === 'close', at: () => (many ? brings : closed), spare: 1 },
      {
        name: many ? `${m.base} ${guard}` : stopCap(r.side),
        on: near === 'stop',
        at: (x) =>
          !guards || wrong || guards.ifStop === null
            ? null
            : add((long ? cmp(x.price, stop) <= 0 : cmp(x.price, stop) >= 0) ? guards.ifStop : x.profit, beside(x)),
      },
      many
        ? { name: `Close ${m.base}`, on: near === 'third', spare: 2, at: (x) => closed && add(closed, beside(x)) }
        : {
            name: 'Reverse',
            spare: 2,
            on: near === 'third',
            at: (x) => (turned && turns?.price ? add(turned, moved(long ? 'short' : 'long', r.size, turns.price, x.price)) : null),
          },
      { name: 'Nothing', on: near === 'none', at: (x) => add(x.profit, beside(x)) },
    ];
  return (
    <>
      <small className="kicker">Only replayed. No order is sent.</small>
      <h2>
        {lost ? (
          <>
            {said.charAt(0).toUpperCase() + said.slice(1)} {many ? 'lose' : 'loses'} <span className="neg">{cash(lost)}</span> in the next
            ten minutes.
          </>
        ) : (
          holds(now.scenario)
        )}
      </h2>
      <p className="asked">
        <span>
          {lost
            ? `${holds(now.scenario)} What would you have done?`
            : theirs
              ? 'Its costliest ten minutes come next. What would you have done?'
              : 'The next ten minutes are hidden. What do you do?'}
        </span>
        {/* Over the amounts it is about. The run counts from the decision on, and says so in the same place. */}
        {!lost && <small>{many ? `${all.length === 2 ? 'Both' : `All ${all.length}`} since entry` : 'P&L since entry'}</small>}
      </p>
      <div className="picks" role="group" aria-label="What do you do?" aria-busy={now.running}>
        <Choice
          name={many ? 'Close everything' : 'Close'}
          nth={1}
          busy={now.running}
          chosen={last === 'close'}
          near={weighs('close')}
          take={() => take('close')}
          does={
            many
              ? // What it costs stands in the result, to the cent of the account. Here the two sums say it.
                `Closes ${each} trades, after fees`
              : `${exit} ${whole} at ${price(closes.price, m)}`
          }
          sum={!lost && <Sum of={many ? brings : closed} />}
        />
        <Choice
          name={many ? `${m.base} ${guard}` : `Set ${withA(guard)}`}
          nth={2}
          busy={now.running}
          off={!valid || !!wrong}
          chosen={last === 'stop'}
          near={weighs('stop')}
          take={() => take('stop')}
          does={wrong ?? `${long ? 'Sells' : 'Buys back'} all of it at`}
          wrong={!!wrong}
          figures={shown.length}
          sum={!wrong && !lost && <Sum of={together(guards?.ifStop ?? null)} />}
        >
          <StopPick
            word={guard}
            value={shown}
            off={now.running}
            fits={valid}
            nudge={nudge}
            type={now.askStop}
            typing={type}
            enter={() => take('stop')}
          />
        </Choice>
        <Choice
          name={many ? `Close ${m.base}` : 'Reverse'}
          nth={3}
          busy={now.running}
          chosen={last === 'third'}
          near={weighs('third')}
          take={() => take('third')}
          does={
            many
              ? `${exit} it${long ? '' : ' back'} at ${price(closes.price, m)}. The rest stays`
              : `${exit} ${units(turns?.size)} ${m.base}. Then you are ${units(r.size)} ${long ? 'short' : 'long'}`
          }
          sum={many ? !lost && <Sum of={together(closed)} /> : <>Fee {costs(turns?.fee ?? null)}</>}
        />
        <Choice
          name="Do nothing"
          nth={4}
          busy={now.running}
          chosen={last === 'none'}
          near={weighs('none')}
          take={() => take('none')}
          does={
            many
              ? `Keeps ${each} trades`
              : r.liquidation === null || lost
                ? `Keeps ${whole}`
                : `Liquidation at ${price(r.liquidation, m)}, ${farOff(r.room)} away`
          }
          sum={<Sum of={lost ? neg(lost) : open} />}
        />
      </div>
      <Worth
        r={r}
        m={m}
        room={room}
        ways={ways}
        says={
          many
            ? `Since entry. The other trades go by the same percent. A jump past ${withA(guard)} fills worse.`
            : `Since entry, with the fees of what closes. A jump past ${withA(guard)} fills worse.`
        }
      />
      <div className="curtainFoot">
        <span role={fault ? 'alert' : 'status'} className={fault ? 'warn' : undefined}>
          {fault || (now.running ? 'Running the ten minutes…' : '')}
        </span>
        {/* Whoever would rather not decide about somebody's trades sees them run. The way out stands above the desk, with its key. */}
        <button type="button" className="leave" disabled={now.running} onClick={() => take('none')}>
          Just show me the ten minutes
        </button>
      </div>
    </>
  );
}
