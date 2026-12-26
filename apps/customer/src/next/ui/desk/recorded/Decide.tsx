/** The question of the recorded hour. Four choices under each other, none of them advised, and each one's whole row is the button. */
import { useEffect, useEffectEvent, useId, useState, type ReactNode } from 'react';
import { add, cmp, isDec, mul, sub } from '../../../base/dec';
import { holds } from '../../../base/recorded-words';
import { stopCap } from '../../../base/stop-words';
import type { Market, Position } from '../../../plug';
import type { ReplayDecision } from '../../../plug/replay';
import { cash, costs, pct, price, tone, units, usePlug } from '../core';
import type { RecordedDesk } from './now';
import { roundUp } from './steps';

type Kind = 'close' | 'stop' | 'flip' | 'none';
const KEYS: readonly Kind[] = ['close', 'stop', 'flip', 'none'];

/** What it does stands in the row itself, so nobody presses a word they have to guess. */
function Choice({
  name,
  nth,
  busy,
  off = false,
  chosen,
  take,
  does,
  sum,
  near,
  children,
}: {
  name: string;
  nth: number;
  busy: boolean;
  off?: boolean;
  chosen: boolean;
  take: () => void;
  does: ReactNode;
  sum: ReactNode;
  near?: (on: boolean) => void;
  children?: ReactNode;
}) {
  const said = useId();
  return (
    <div
      className="choice"
      data-chosen={chosen || undefined}
      onPointerEnter={() => near?.(true)}
      onPointerLeave={(e) => near?.(e.currentTarget.contains(document.activeElement))}
      onFocus={() => near?.(true)}
      onBlur={() => near?.(false)}
    >
      <button type="button" disabled={busy || off} aria-describedby={said} aria-keyshortcuts={String(nth)} onClick={take}>
        <kbd aria-hidden>{nth}</kbd>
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

export function Decide({ now, r, m }: { now: RecordedDesk; r: Position; m: Market }) {
  const p = usePlug(),
    [last, choose] = useState<Kind | null>(null),
    [fault, tell] = useState(''),
    [typing, type] = useState(false);
  const stop = now.stop ?? '',
    valid = isDec(stop) && cmp(stop, '0') > 0,
    long = r.side === 'long',
    closes = p.preview({ do: 'close', market: r.market, share: '1', kind: 'market' }),
    turns = p.preview({ do: 'flip', market: r.market }),
    guards = valid ? p.preview({ do: 'protect', market: r.market, stop, target: 'keep' }) : null,
    wrong = guards?.problems.find((x) => x.weight === 'stops')?.words,
    exit = long ? 'Sells' : 'Buys',
    all = `${units(r.size)} ${m.base}`;
  const step = roundUp(
    r.liquidation === null ? '1' : mul(sub(long ? r.mark : r.liquidation, long ? r.liquidation : r.mark), '0.1', 'ceil'),
    m.priceStep(r.mark),
  );
  const decisions: Record<Kind, ReplayDecision> = {
    close: { kind: 'close', symbol: r.market, share: '1', orderType: 'market', price: null },
    stop: { kind: 'protect', symbol: r.market, stopAction: 'set', stopPrice: stop, targetAction: 'keep', targetPrice: null },
    flip: { kind: 'flip', symbol: r.market },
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
  return (
    <>
      <h2>{holds(now.scenario)}</h2>
      <p>The next ten minutes are hidden. What do you do?</p>
      <div className="picks" role="group" aria-label="What do you do?" aria-busy={now.running}>
        <Choice
          name="Close"
          nth={1}
          busy={now.running}
          chosen={last === 'close'}
          take={() => take('close')}
          does={`${exit} ${all} at ${price(closes.price, m)}`}
          sum={<i className={tone(closes.earns?.amount)}>{cash(closes.earns?.amount, true)}</i>}
        />
        <Choice
          name="Set a stop"
          nth={2}
          busy={now.running}
          off={!valid || !!wrong}
          chosen={last === 'stop'}
          near={now.weigh}
          take={() => take('stop')}
          does={wrong ?? `${stopCap(r.side)}s there. A jump past it fills worse`}
          sum={wrong ? null : <i className={tone(guards?.ifStop)}>{cash(guards?.ifStop, true)}</i>}
        >
          <span className="stopPick">
            <button type="button" aria-label="Lower the stop" disabled={now.running || !valid} onClick={() => nudge(-1)}>
              −
            </button>
            <input
              aria-label="Stop price"
              inputMode="decimal"
              autoComplete="off"
              value={valid && !typing ? price(stop, m) : stop}
              disabled={now.running}
              onFocus={() => type(true)}
              onBlur={() => type(false)}
              onChange={(e) => now.askStop(e.target.value.replace(/[^\d.]/g, ''))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  take('stop');
                }
                if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
                e.preventDefault();
                nudge(e.key === 'ArrowUp' ? 1 : -1);
              }}
            />
            <button type="button" aria-label="Raise the stop" disabled={now.running || !valid} onClick={() => nudge(1)}>
              +
            </button>
          </span>
        </Choice>
        <Choice
          name="Reverse"
          nth={3}
          busy={now.running}
          chosen={last === 'flip'}
          take={() => take('flip')}
          does={`${exit} ${units(turns.size)} ${m.base}. Then you are ${units(r.size)} ${long ? 'short' : 'long'}`}
          sum={<>Fee {costs(turns.fee)}</>}
        />
        <Choice
          name="Do nothing"
          nth={4}
          busy={now.running}
          chosen={last === 'none'}
          take={() => take('none')}
          does={r.liquidation === null ? `Keeps ${all}` : `Liquidation at ${price(r.liquidation, m)}, ${pct(r.room, 1, false)} away`}
          sum={<i className={tone(r.profit)}>{cash(r.profit, true)}</i>}
        />
      </div>
      <div className="curtainFoot">
        <span role={fault ? 'alert' : 'status'} className={fault ? 'warn' : undefined}>
          {fault || (now.running ? 'Running the ten minutes…' : '')}
        </span>
        <button type="button" className="leave" onClick={now.back}>
          Not now <kbd>Esc</kbd>
        </button>
      </div>
    </>
  );
}
