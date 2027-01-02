/** What the forms at the right of the chart are made of: one amount that leads, a few choices under it, what it would do, and one press. */
import { useContext, useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import type { Counts } from '../../base/command/field-number.ts';
import { WhichNumber } from '../columns/which-number.tsx';
import { HouseIs, type Step } from '../columns/kit.tsx';
import { useCol } from '../columns/pieces.tsx';
import { grouped, useNumber, useWhole } from '../columns/number.ts';
import type { Page } from '../columns/trail.ts';
import { Lens } from './parts.tsx';
import { onItsWay, useGoing, useStageKeys } from './stage-keys.ts';
import { useOn } from '../columns/kept.ts';
import { pressedEnter, useMeant } from '../columns/meant.ts';
import { ENTER } from '../../base/keys.ts';
import { whileItRests } from '../../base/press.ts';
export { onItsWay, useGoing };

export const Say = ({ children, warn, lead }: { children: ReactNode; warn?: boolean; lead?: boolean }): JSX.Element => (
  <p className={`say-so${warn ? ' warn' : ''}${lead ? ' leads' : ''}`} role={warn ? 'status' : undefined}>
    {children}
  </p>
);
export const Tell = ({
  name,
  children,
  was,
  open,
}: {
  name: ReactNode;
  children: ReactNode;
  /** It is the market's and nobody's own, so it can be read while amounts are hidden. */ open?: boolean;
  /** How it stands now, before it. */ was?: ReactNode;
}): JSX.Element => (
  <div className={`tell${was !== undefined ? ' two' : ''}`} data-open={open || undefined}>
    <span>{name}</span>
    {was !== undefined ? <small>{was}</small> : null}
    <b>{children}</b>
  </div>
);
export const Group = ({
  name,
  more,
  children,
  className = '',
}: {
  name: ReactNode;
  more?: ReactNode;
  children: ReactNode;
  className?: string;
}): JSX.Element => (
  <section className={`group ${className}`}>
    <header>
      <h3>{name}</h3>
      {more ? <span>{more}</span> : null}
    </header>
    {children}
  </section>
);
export const Line = ({
  to,
  press,
  face,
  name,
  more,
  a,
  b,
  warn,
  title,
}: {
  to?: Page;
  press?: () => void;
  face?: ReactNode;
  name: ReactNode;
  more?: ReactNode;
  a?: ReactNode;
  b?: ReactNode;
  warn?: boolean;
  title?: string;
}): JSX.Element => {
  const h = useContext(HouseIs),
    c = useCol(),
    what = (
      <>
        {face ?? null}
        <span className="name">
          {name}
          {more ? <small>{more}</small> : null}
        </span>
        {a !== undefined ? <span className="n a">{a}</span> : null}
        {b !== undefined ? <span className="n b">{b}</span> : null}
      </>
    ),
    look = { className: `s-line${warn ? ' warn' : ''}`, title };
  // One that leads nowhere is read and no button: it would light up under the hand and do nothing.
  return to || press ? (
    <button type="button" {...look} onClick={() => (to ? h.open(c.lane, c.at, '', to) : press?.())}>
      {what}
    </button>
  ) : (
    <div {...look}>{what}</div>
  );
};

/** While nobody types in it, a number stands there as it is read: 45,812. What is typed is read as number.ts reads it. */
export function useTyped(
  value: string,
  set: (v: string) => void,
  words = false,
  counts?: Counts,
): {
  ref: React.RefObject<HTMLInputElement | null>;
  value: string;
  onChange(e: React.ChangeEvent<HTMLInputElement>): void;
  onFocus(): void;
  onBlur(): void;
} {
  const ref = useRef<HTMLInputElement>(null),
    [on, turn] = useState(false),
    n = useNumber(value, set, { words, counts }),
    shown = on ? n.value : grouped(n.value),
    whole = useWhole(shown);
  useEffect(() => {
    if (on) ref.current?.select();
  }, [on]);
  return {
    ref,
    value: shown,
    onChange: n.onChange,
    onFocus: () => {
      turn(true);
      if (ref.current) whole(ref.current);
    },
    onBlur: () => {
      turn(false);
      n.left();
    },
  };
}
interface BigProps {
  label: ReactNode;
  value: string;
  set(v: string): void;
  go(): void;
  wrong?: boolean;
  dollars?: boolean;
  unit?: string;
  /** "0.01 btc" and "$500" may be typed as they are said. */ said?: boolean;
  /** Counts in dollars or in the coin. */ units?:
    { of: readonly (readonly [string, string])[]; on: string; set(v: string): void } | undefined;
  under?: ReactNode;
  /** What is typed, so that "1.000" is asked and never guessed. */ counts?: Counts | undefined;
}
/**
 * Enter in a field presses the form's own button, because that button carries the sign for Enter. It does what the button says then, "Allow trading"
 * too, and waits as long as the button does until new words were seen (`useMeant`).
 */
export function entered(e: React.KeyboardEvent<HTMLInputElement>, go: () => void): void {
  if (!pressedEnter(e)) return;
  const button = e.currentTarget.closest('.form, .m-form')?.querySelector<HTMLButtonElement>('button.press:not(.quiet), button.m-go');
  // What ends another device's permission is pressed on its own button, never from a field. The keyboard only comes to it.
  if (button?.dataset.ends !== undefined) button.focus({ preventScroll: true });
  else if (button) button.click();
  else go();
}
/** The one thing that is typed. Every key is answered under it at once. */
export function Big({ label, value, set, go, wrong, dollars, unit, said, units, under, counts }: BigProps): JSX.Element {
  const typed = useTyped(value, set, said, counts);
  useOn([], () => {
    typed.ref.current?.focus({ preventScroll: true });
  });
  return (
    <div className={`big${wrong ? ' wrong' : ''}`}>
      <label>
        <span>{label}</span>
        <span className="big-row">
          {dollars ? <i>$</i> : null}
          <input
            data-main=""
            {...typed}
            inputMode="decimal"
            autoComplete="off"
            spellCheck={false}
            placeholder="0"
            aria-invalid={wrong}
            onKeyDown={(e) => entered(e, go)}
          />
          {unit ? <em>{unit}</em> : null}
        </span>
      </label>
      <WhichNumber value={value} pick={set} unit={dollars ? '$' : (unit ?? units?.of.find(([one]) => one === units.on)?.[1])} />
      {units ? <Lens label="Counted in" of={units.of} on={units.on} set={units.set} /> : null}
      {under ? <p className="big-under">{under}</p> : null}
    </div>
  );
}
/** A smaller thing that is typed, in one line with its name. */
export const Small = ({
  label,
  value,
  set,
  go,
  dollars,
  wide,
  placeholder,
  near,
}: {
  label: string;
  value: string;
  set(v: string): void;
  go(): void;
  dollars?: boolean;
  wide?: boolean;
  placeholder?: string;
  /** It is a price, and this is the one of now. */ near?: string | null | undefined;
}): JSX.Element => {
  const n = useTyped(value, set, false, { near });
  return (
    <label className={`small-field${wide ? ' wide' : ''}`}>
      <span>{label}</span>
      {dollars ? <i>$</i> : null}
      <input
        {...(wide ? { value, onFocus: (e) => e.target.select(), onChange: (e) => set(e.target.value) } : n)}
        inputMode={wide ? 'text' : 'decimal'}
        autoComplete="off"
        spellCheck={false}
        placeholder={placeholder}
        onKeyDown={(e) => entered(e, go)}
      />
    </label>
  );
};
/** `near`: these are distances from a price that moves, so the chosen one stays marked while it does. */
export const Picks = ({
  of,
  on,
  set,
  near,
  label,
}: {
  of: readonly (readonly [string, string])[];
  on: string;
  set(v: string): void;
  near?: boolean;
  label: string;
}): JSX.Element => (
  <div className="picks" role="group" aria-label={label}>
    {of.map(([w, v]) => (
      <button
        key={w}
        type="button"
        aria-disabled={!v || undefined}
        aria-pressed={!!v && (v === on || (!!near && Math.abs(Number(v) / Number(on) - 1) < 0.004))}
        onMouseDown={(e) => {
          // Leave Enter with the field. Tab still puts it on the choice itself.
          if (e.button !== 0) return;
          const form = e.currentTarget.closest('.form');
          const field = form?.querySelector<HTMLInputElement>('input:focus') ?? form?.querySelector<HTMLInputElement>('input[data-main]');
          if (field) {
            e.preventDefault();
            field.focus({ preventScroll: true });
          }
        }}
        onClick={() => {
          if (v) set(v);
        }}
      >
        {w}
      </button>
    ))}
  </div>
);
export function Press({
  children,
  press,
  begins,
  tries,
  autoFocus,
  off,
  quiet,
  hint = ENTER,
  step,
}: {
  children: ReactNode;
  press(): void;
  /** The finger is down on it: what the next page asks can go out now. */ begins?: () => void;
  /** It was pressed while it is off. */ tries?: () => void;
  /** It takes the place of the hold: the keyboard comes to it, and it waits until its words were seen. */ autoFocus?: boolean;
  off?: boolean;
  quiet?: boolean;
  hint?: string;
  step?: Step | undefined;
}): JSX.Element {
  const go = useMeant(step?.words ?? '', !step && !!off, () => (step ? void step.start() : press()), autoFocus, tries);
  return (
    <button
      key={step?.words}
      type="button"
      autoFocus={autoFocus}
      data-ends={step?.ends ? '' : undefined}
      className={`press${quiet ? ' quiet' : ''}`}
      {...go}
      onPointerDown={(e) => {
        go.onPointerDown();
        if (begins && !step && !go['aria-disabled'] && e.isPrimary && e.button === 0) begins();
      }}
      {...whileItRests(step || go['aria-disabled'] ? undefined : begins)}
    >
      {step ? step.words : children}
      {quiet ? null : <kbd>{hint}</kbd>}
    </button>
  );
}

/** How many times its own money a trade is. The numbers stand where they belong on the way from 1 to the most, and any number between can be taken. */
export function Lever({ value, most, set }: { value: number; most: number; set(v: number): void }): JSX.Element {
  const el = useRef<HTMLDivElement>(null),
    end = Math.log(Math.max(2, most)),
    at = (v: number): number => Math.log(Math.max(1, v)) / end,
    take = (e: React.PointerEvent): void => {
      const r = el.current!.getBoundingClientRect(),
        pad = 23 * (r.width / (el.current!.offsetWidth || 1));
      set(
        Math.max(1, Math.min(most, Math.round(Math.exp(Math.max(0, Math.min(1, (e.clientX - r.left - pad) / (r.width - 2 * pad))) * end)))),
      );
    };
  const marks = [1, 2, 3, 5, 10, 20, 40].filter((v) => v < most && at(most) - at(v) > 0.11).concat(most),
    step = (by: number): void => set(Math.max(1, Math.min(most, value + by)));
  return (
    <div
      className="lever"
      ref={el}
      role="slider"
      tabIndex={0}
      aria-label="Leverage"
      aria-valuemin={1}
      aria-valuemax={most}
      aria-valuenow={value}
      aria-valuetext={`${value} times`}
      onPointerDown={(e) => {
        if (e.button) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        take(e);
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) take(e);
      }}
      onKeyDown={(e) => {
        const by = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1 : 0;
        if (by) {
          e.preventDefault();
          step(e.shiftKey ? by * 5 : by);
        }
      }}
    >
      {marks.map((v) => (
        <small key={v} style={{ left: `calc(23px + (100% - 46px) * ${at(v)})` }}>
          {v}
        </small>
      ))}
      <i style={{ left: `calc((100% - 46px) * ${at(value)})` }}>{value}×</i>
    </div>
  );
}

/** Where a page goes when it is done: the receipt takes the place of the form, and beside it the coin stays. */
export function useAfter(): (page: Page, coin: Page | null) => void {
  const h = useContext(HouseIs),
    c = useCol();
  return (page, coin) => {
    if (c.at > 0) h.open('stage', c.at - 1, '', page);
    else {
      if (coin) {
        h.open('home', 0, '', coin);
        h.open('stage', 0, '', page);
      } else h.open('home', 0, '', page);
    }
  };
}
/** Escape takes one step back inside a form before it leaves it. */
export function useBack(on: boolean, back: () => void): void {
  useStageKeys(on, back, true);
}
