import { useId, useState, type KeyboardEvent } from 'react';
import { keys } from '../../../base/keys';
import type { Dec, Market } from '../../../plug';
import { Pop } from '../boxes/Pop';
import { Icon, useShell } from '../core';
import { Field } from '../look';
import type { Plan } from './plan';
import './margin.css';

const MODES = ['cross', 'isolated'] as const;
type Mode = (typeof MODES)[number];
const NAMES: Record<Mode, string> = { cross: 'Cross', isolated: 'Isolated' };
const QUICK = [1, 2, 5, 10];
/** The most this market takes. Null: its rules aren't read, and then nothing is offered. */
const mostIn = (m: Market): number | null => (m.unread?.includes('maxLeverage') ? null : m.maxLeverage);

/** The margin and the leverage in the head of the ticket, in one small button. What changes them opens under it. */
export function Margin({ m, t }: { m: Market; t: Plan }) {
  const now = useId(),
    most = mostIn(m);
  return (
    <Pop
      className="marginFace"
      kind="marginPop"
      label="Margin mode and leverage"
      aria-describedby={now}
      disabled={most === null}
      face={
        <>
          <span id={now}>{(t.mode ? NAMES[t.mode] + ' · ' : 'Leverage ') + (most === null && !t.pos ? 'Unknown' : t.lev + '×')}</span>
          <Icon name="down" size={9} />
        </>
      }
    >
      {(close) => most !== null && <Choices m={m} t={t} most={most} close={close} />}
    </Pop>
  );
}

/**
 * While nothing is open, a choice goes into the order that is being written, and out with its review. An open position keeps what it has: there a
 * choice stays in this panel until its own review.
 */
function Choices({ m, t, most, close }: { m: Market; t: Plan; most: number; close: () => void }) {
  const { review } = useShell(),
    why = useId();
  const { pos, setting } = t;
  const quick = most >= 1 ? [...QUICK.filter((n) => n < most), most] : [];
  // What stands in the field until it is left: "4" may be on its way to "40", and 40 to a slip of the hand. Only then does the order get it.
  const [typed, type] = useState<string | null>(null);
  const shown = typed ?? t.lev,
    fits = (v: Dec) => /^[1-9]\d{0,3}$/.test(v) && Number(v) <= most,
    good = fits(shown);
  const stands = pos ? { leverage: pos.leverage, marginMode: pos.marginMode } : setting;
  // Without a margin that was read or picked, nothing says what would be set.
  const changed = t.mode !== null && (!stands || stands.leverage !== shown || stands.marginMode !== t.mode);
  const take = (v: Dec) => {
    if (pos) return type(v);
    type(null);
    if (v !== t.lev) t.pick({ leverage: v });
  };
  const barred = (mode: Mode) => (m.isolatedOnly ? mode === 'cross' : !!pos && mode !== pos.marginMode);
  const note = m.isolatedOnly ? m.base + ' takes isolated margin only' : pos ? 'Close position to switch mode' : null;
  const ask = () => {
    if (!good || !changed || !t.mode) return;
    take(shown);
    close();
    review({ do: 'leverage', market: m.id, leverage: shown, marginMode: t.mode });
  };
  /** C and I choose the margin and a digit begins the leverage, from wherever the cursor is in the panel. Enter then means the field. */
  const byKey = (e: KeyboardEvent<HTMLElement>) => {
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return false;
    const field = e.currentTarget.querySelector<HTMLInputElement>('[data-label="Leverage"] input'),
      mode = MODES.find((one) => one[0] === e.key.toLowerCase());
    if (!mode && (e.target === field || !/^[1-9]$/.test(e.key))) return false;
    e.preventDefault();
    if (mode && !pos && !barred(mode)) t.pick({ marginMode: mode });
    field?.focus();
    if (mode) field?.select();
    else type(e.key);
    return true;
  };
  return (
    <div
      className="marginChoices"
      onKeyDown={(e) => {
        if (byKey(e)) return;
        if (e.key === 'Enter' && e.shiftKey) {
          e.preventDefault();
          return ask();
        }
        if (e.key !== 'Enter' || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return;
        e.preventDefault();
        if (!good) return;
        if (pos && changed) return ask();
        take(shown);
        close();
      }}
    >
      <div className="tabs segment" role="group" aria-label="Margin mode">
        {MODES.map((mode) => (
          <button
            type="button"
            key={mode}
            aria-pressed={t.mode === mode}
            title={NAMES[mode][0]}
            aria-describedby={barred(mode) ? why : undefined}
            data-start={(t.mode ?? 'cross') === mode ? '' : undefined}
            className={t.mode === mode ? 'active' : ''}
            disabled={barred(mode)}
            onClick={() => {
              if (!pos) t.pick({ marginMode: mode });
            }}
          >
            {NAMES[mode]}
          </button>
        ))}
      </div>
      {note && (
        <small id={why} className="marginNote">
          {note}
        </small>
      )}
      <div className="chips" role="group" aria-label="Quick leverage">
        {quick.map((n) => (
          <button
            type="button"
            key={n}
            aria-pressed={shown === String(n)}
            className={shown === String(n) ? 'active' : ''}
            onClick={() => take(String(n))}
          >
            {n}×
          </button>
        ))}
      </div>
      <Field
        label="Leverage"
        value={shown}
        change={type}
        range={['1', String(most)]}
        unit={'max ' + most + '×'}
        hint="Drag the label or use ↑ ↓"
        finish={() => {
          if (typed === null) return;
          if (good) take(typed);
          else type(null);
        }}
      />
      <div className="marginFoot">
        <small role="status">
          {!good
            ? 'Whole number, 1 to ' + most
            : !t.mode
              ? 'Choose cross or isolated'
              : !changed
                ? 'Active on ' + m.base
                : pos
                  ? ''
                  : 'Goes with your order'}
        </small>
        <button type="button" title={keys('shift enter')} disabled={!good || !changed} onClick={ask}>
          {pos ? 'Review leverage' : 'Apply now'}
        </button>
      </div>
    </div>
  );
}
