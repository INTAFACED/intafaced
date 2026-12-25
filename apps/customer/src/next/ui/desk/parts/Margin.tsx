import { useId, useState } from 'react';
import type { Dec, Market } from '../../../plug';
import { Pop } from '../boxes/Pop';
import { Icon, useShell } from '../core';
import { Field } from '../look';
import type { Plan } from './plan';
import './margin.css';

const MODES = ['cross', 'isolated'] as const;
type Mode = (typeof MODES)[number];
const NAMES: Record<Mode, string> = { cross: 'Cross', isolated: 'Isolated' };
const QUICK = [1, 2, 5, 10, 20];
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
          <span id={now}>{NAMES[t.mode] + ' · ' + (most === null && !t.pos ? 'Unknown' : t.lev + '×')}</span>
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
  // What stands in the field, also while it is no leverage yet: "1" on its way to "12".
  const [typed, type] = useState<string | null>(null);
  const shown = typed ?? t.lev,
    fits = (v: Dec) => /^[1-9]\d{0,3}$/.test(v) && Number(v) <= most,
    good = fits(shown);
  const stands = pos ? { leverage: pos.leverage, marginMode: pos.marginMode } : setting;
  const changed = !stands || stands.leverage !== shown || stands.marginMode !== t.mode;
  const pick = (v: string) => {
    type(v);
    if (!pos && fits(v)) t.levTo(v);
  };
  const barred = (mode: Mode) => (m.isolatedOnly ? mode === 'cross' : !!pos && mode !== pos.marginMode);
  const note = m.isolatedOnly ? m.base + ' takes isolated margin only' : pos ? 'Close position to switch mode' : null;
  const ask = () => {
    if (!good || !changed) return;
    close();
    review({ do: 'leverage', market: m.id, leverage: shown, marginMode: t.mode });
  };
  return (
    <div
      className="marginChoices"
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return;
        e.preventDefault();
        if (pos) ask();
        else if (good) close();
      }}
    >
      <div className="tabs segment" role="group" aria-label="Margin mode">
        {MODES.map((mode) => (
          <button
            type="button"
            key={mode}
            aria-pressed={t.mode === mode}
            aria-describedby={barred(mode) ? why : undefined}
            data-start={t.mode === mode ? '' : undefined}
            className={t.mode === mode ? 'active' : ''}
            disabled={barred(mode)}
            onClick={() => {
              if (!pos) t.modeTo(mode);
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
        {QUICK.filter((n) => n <= most).map((n) => (
          <button
            type="button"
            key={n}
            aria-pressed={shown === String(n)}
            className={shown === String(n) ? 'active' : ''}
            onClick={() => pick(String(n))}
          >
            {n}×
          </button>
        ))}
      </div>
      <Field
        label="Leverage"
        value={shown}
        change={pick}
        range={['1', String(most)]}
        unit={'max ' + most + '×'}
        hint="Drag the label or use ↑ ↓"
        finish={() => {
          if (!good) type(null);
        }}
      />
      <div className="marginFoot">
        <small role="status">
          {!good ? 'Whole number, 1 to ' + most : !changed ? 'Set in ' + m.base : pos ? '' : 'Goes with your order'}
        </small>
        <button type="button" disabled={!good || !changed} onClick={ask}>
          {pos ? 'Review leverage' : 'Apply now'}
        </button>
      </div>
    </div>
  );
}
