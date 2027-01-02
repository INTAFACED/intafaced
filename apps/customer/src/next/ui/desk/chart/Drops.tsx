/** What stands under the chart's smaller buttons. It comes with its menus right after the desk (`Menus.tsx`), so no press waits. */
import { createElement, useState, type ComponentProps } from 'react';
import { keys, MOD_WORDS } from '../../../base/keys';
import { extra, later } from '../../columns/later';
import { Icon } from '../core';
import { plotInk } from '../look/chart';
import { type ChartChoice, Glyph, label, STYLES } from './Chart';
import { SCALES } from './names';
import type { Way } from '../doing';
import { type Drawing, type Shape, SHAPES, type Tool } from './drawings';
import type { OwnFormProps } from './OwnLine';
import type { Kind } from './scale';
import type { Stage, Style } from './stage';
import { type Interval, INTERVALS, lasts, readInterval } from './steps';
import { fit, INKS, ownId, ownOf, type Reads, type Used } from './studies';

export function StyleList({
  chosen,
  scale,
  set,
  close,
}: {
  chosen: Style;
  scale: Kind;
  set: (p: Partial<ChartChoice>) => void;
  close: () => void;
}) {
  return (
    <>
      {STYLES.map(([s, name, d]) => (
        <button
          key={s}
          type="button"
          aria-pressed={s === chosen}
          className={s === chosen ? 'on' : ''}
          onClick={() => {
            set({ style: s });
            close();
          }}
        >
          <Glyph d={d} />
          {name}
          {s === chosen && (
            <small>
              <Icon name="check" size={12} />
            </small>
          )}
        </button>
      ))}
      <hr />
      {SCALES.map(([s, name]) => (
        <button
          key={s}
          type="button"
          aria-pressed={s === scale}
          className={s === scale ? 'on' : ''}
          onClick={() => {
            set({ scale: s, ...(s === 'percent' ? {} : { vs: [] }) });
            close();
          }}
        >
          {name}
          {s === scale && (
            <small>
              <Icon name="check" size={12} />
            </small>
          )}
        </button>
      ))}
    </>
  );
}
export function IntervalList({
  value,
  set,
  mine,
  keep,
  own,
  type,
  close,
}: {
  value: Interval;
  set: (v: Interval) => void;
  mine: readonly Interval[];
  keep: (all: readonly Interval[]) => void;
  /** What was typed stays, also while this is shut. */ own: string;
  type: (text: string) => void;
  close: () => void;
}) {
  const all = [...INTERVALS, ...mine.filter((v) => !INTERVALS.includes(v))].sort((a, b) => lasts(a) - lasts(b)),
    typed = readInterval(own);
  return (
    <>
      <form
        className="field"
        onSubmit={(e) => {
          e.preventDefault();
          if (typed) {
            set(typed);
            type('');
            close();
          }
        }}
      >
        <input
          data-start
          aria-label="Your own interval"
          placeholder="Type 45m, 3h, 2d"
          value={own}
          onChange={(e) => type(e.target.value)}
        />
        {own && <small>{typed ? label(typed) : '?'}</small>}
      </form>
      {all.map((v) => (
        <div className="line" key={v}>
          <button
            type="button"
            className={v === value ? 'on' : ''}
            onClick={() => {
              set(v);
              close();
            }}
          >
            {label(v)}
          </button>
          <button
            type="button"
            className={'tool ' + (mine.includes(v) ? 'on' : '')}
            aria-pressed={mine.includes(v)}
            aria-label={'Keep ' + label(v) + ' in the row'}
            title="Pin interval"
            onClick={() => keep(mine.includes(v) ? mine.filter((x) => x !== v) : [...mine, v].sort((a, b) => lasts(a) - lasts(b)))}
          >
            <Icon name="star" size={12} fill={mine.includes(v)} />
          </button>
        </div>
      ))}
    </>
  );
}
const OwnWay = later<OwnFormProps>(() => import('./OwnLine').then((it) => it.OwnForm));
function OwnForm(props: OwnFormProps) {
  const { is } = OwnWay.useWay(true);
  return is ? createElement(is, props) : null;
}
function Setting({
  name,
  value,
  read,
  change,
}: {
  name: string;
  value: number;
  read: (t: string) => number | null;
  change: (v: number) => void;
}) {
  const [text, type] = useState(String(value));
  return (
    <label className="setting">
      {name}
      <input
        inputMode="decimal"
        value={text}
        onChange={(e) => {
          type(e.target.value);
          const v = read(e.target.value);
          if (v !== null) change(v);
        }}
        onBlur={() => type(String(value))}
        onKeyDown={(e) => {
          const by = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
          if (!by) return;
          e.preventDefault();
          const v = read(String(value + by * (Number.isInteger(value) ? 1 : 0.1)));
          if (v !== null) {
            change(+v.toFixed(3));
            type(String(+v.toFixed(3)));
          }
        }}
      />
    </label>
  );
}
export function StudySettings({
  u,
  s,
  change,
  alert,
  drop,
  close,
}: {
  u: Used;
  s: NonNullable<ReturnType<Reads['studyOf']>>;
  change: (p: Partial<Used>) => void;
  alert: ((el: Element) => void) | undefined;
  drop: () => void;
  close: () => void;
}) {
  const own = ownOf(u.id);
  return (
    <>
      <h4>{s.name}</h4>
      {own && (
        <OwnForm
          was={own}
          done={({ name, text }) => {
            change({ id: ownId(name, text) });
            close();
          }}
        />
      )}
      {s.inputs.map((input, i) => (
        <Setting
          key={input.name}
          name={input.name}
          value={u.p[i] ?? input.first}
          read={(t) => fit(input, t)}
          change={(v) => change({ p: s.inputs.map((x, k) => (k === i ? v : (u.p[k] ?? x.first))) })}
        />
      ))}
      <div className="setting">
        <span>Colour</span>
        <span className="swatches">
          {INKS.map((i) => (
            <button
              type="button"
              key={i}
              aria-label={i}
              aria-pressed={u.ink === i}
              className={(u.ink ?? s.traces[0]!.ink) === i ? 'on' : ''}
              style={{ color: plotInk[i] }}
              onClick={() => change({ ink: i })}
            />
          ))}
        </span>
      </div>
      <hr />
      {alert && (
        <button
          type="button"
          onClick={(e) => {
            alert(e.currentTarget);
            close();
          }}
        >
          Alert me…
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          change({ hidden: !u.hidden });
          close();
        }}
      >
        {u.hidden ? 'Show' : 'Hide'}
      </button>
      <button type="button" onClick={drop}>
        Remove
      </button>
    </>
  );
}
const DrawnList = extra<ComponentProps<typeof import('./Drawn').DrawnList>>(() => import('./Drawn').then((it) => it.DrawnList));
const GROUPS = [...new Set(SHAPES.map((s) => s.group))].map((name) => ({ name, all: SHAPES.filter((s) => s.group === name) }));
export function DrawMenu({
  tool,
  take,
  mine,
  pin,
  stage,
  drawings,
  close,
  turn,
  turns,
  stays,
  keepTool,
}: {
  /** After a line the tool stays for the next one. */
  stays: boolean;
  keepTool: (is: boolean) => void;
  /** Undo and redo, over everything that was done on this chart. */
  turn: (way: Way) => void;
  /** Whether there is a step that way. */
  turns: (way: Way) => boolean;
  tool: Shape | null;
  take: (s: Tool) => void;
  mine: readonly string[];
  pin: (all: readonly string[]) => void;
  stage: Stage | null;
  drawings: readonly Drawing[];
  close: () => void;
}) {
  return (
    <>
      {GROUPS.map(({ name, all }) => (
        <div key={name} role="group" aria-label={name}>
          <h4>{name}</h4>
          <div className="two">
            {all.map((s) => (
              <div className="line" key={s.shape}>
                <button
                  type="button"
                  aria-pressed={tool === s.shape}
                  // The key is told beside the name and not as a part of it.
                  aria-keyshortcuts={s.key && `Alt+${s.key}`}
                  className={tool === s.shape ? 'on' : ''}
                  onClick={() => {
                    take(s);
                    close();
                    stage?.focus();
                  }}
                >
                  <Glyph d={s.icon} size={14} />
                  {s.name}
                  {s.key && <small aria-hidden>{keys('alt ' + s.key)}</small>}
                </button>
                <button
                  type="button"
                  className={'tool ' + (mine.includes(s.shape) ? 'on' : '')}
                  aria-pressed={mine.includes(s.shape)}
                  aria-label={'Keep ' + s.name + ' in the row'}
                  title="Pin tool"
                  onClick={() => pin(mine.includes(s.shape) ? mine.filter((x) => x !== s.shape) : [...mine, s.shape])}
                >
                  <Icon name="star" size={12} fill={mine.includes(s.shape)} />
                </button>
              </div>
            ))}
          </div>
        </div>
      ))}
      <label className="spread">
        Keep the tool in hand
        <input role="switch" type="checkbox" checked={stays} onChange={(e) => keepTool(e.target.checked)} />
      </label>
      <p>
        {MOD_WORDS}: no snapping. Shift: straight or 45°. Pull a line with {MOD_WORDS} for a second one.
      </p>
      <hr />
      <div className="two">
        <button type="button" disabled={!turns('back')} onClick={() => turn('back')}>
          <Glyph d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" size={14} />
          Undo<small>{keys('mod Z')}</small>
        </button>
        <button type="button" disabled={!turns('ahead')} onClick={() => turn('ahead')}>
          <Glyph d="M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" size={14} />
          Redo<small>{keys('mod shift Z')}</small>
        </button>
      </div>
      {stage && drawings.length > 0 && (
        <>
          <hr />
          <DrawnList stage={stage} drawings={drawings} close={close} />
        </>
      )}
    </>
  );
}
