/** What is typed on a selected chart: an interval or a market, for this chart alone. The first letter opened it, and every other one lands in its field. */
import { useLayoutEffect, useRef, useState } from 'react';
import type { MarketId } from '../../../plug';
import { composing } from '../../../base/keys';
import { MarketRow, useFound } from '../boxes/found';
import { label } from './Chart';
import { readInterval, type Interval } from './steps';

export function Typed({
  first,
  step,
  market,
  done,
}: {
  first: string;
  step: (to: Interval) => void;
  market: (to: MarketId) => void;
  /** `back`: the keyboard goes to the chart again. */ done: (back: boolean) => void;
}) {
  const [text, type] = useState(first),
    [at, light] = useState(0),
    field = useRef<HTMLInputElement>(null),
    iv = readInterval(text),
    found = useFound(text, 6),
    own = iv ? 1 : 0,
    lit = Math.min(at, own + (found?.length ?? 0) - 1);
  // Before the next key is heard, so that it is written here too.
  useLayoutEffect(() => {
    field.current!.focus({ preventScroll: true });
    field.current!.setSelectionRange(1, 1);
  }, []);
  const take = (n: number) => {
    const to = found?.[n - own];
    if (!text.trim() || (!(iv && n === 0) && !to)) return;
    done(true);
    if (iv && n === 0) step(iv);
    else market(to!.id);
  };
  return (
    <div
      className="typed"
      role="dialog"
      aria-label="Interval or market"
      // A press on a row keeps the cursor in the field, so that the press is heard.
      onMouseDown={(e) => e.target !== field.current && e.preventDefault()}
      onKeyDown={(e) => {
        if (composing(e.nativeEvent)) return;
        // Nothing that is typed here reaches the desk's own keys.
        e.stopPropagation();
        if (e.key === 'Escape') done(true);
        else if (e.key === 'Enter') {
          if (!e.repeat) take(lit);
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const n = own + (found?.length ?? 0);
          if (n) light((lit + (e.key === 'ArrowDown' ? 1 : n - 1)) % n);
        } else return;
        e.preventDefault();
      }}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && done(false)}
    >
      <input
        ref={field}
        aria-label="Interval or market"
        placeholder="15, 4h or SOL"
        autoComplete="off"
        spellCheck={false}
        value={text}
        onChange={(e) => {
          type(e.target.value);
          light(0);
        }}
      />
      {iv && (
        <button type="button" className={'pickRow' + (lit === 0 ? ' lit' : '')} onClick={() => take(0)}>
          <b>{label(iv)}</b>
          <small>Interval</small>
        </button>
      )}
      {text.trim() && found?.map((m, i) => <MarketRow key={m.id} id={m.id} lit={lit === i + own} choose={() => take(i + own)} />)}
      {text.trim() && !iv && !found?.length && <small role="status">{found ? 'No such interval or market' : 'Loading markets…'}</small>}
    </div>
  );
}
