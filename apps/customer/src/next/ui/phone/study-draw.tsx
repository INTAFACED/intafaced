/** Drawing with one thumb: the tools under the chart, what can be done to the one that is picked, and the list of all that is drawn on this market. */
import { useState, type JSX } from 'react';
import { isAnchor, MOST_BANDS } from '../desk/chart/anchors.ts';
import { forAll, GLYPHS, lined, restyled, stands } from '../desk/chart/drawn-words.ts';
import { kindOf, SHAPES, toolOf, type Drawing, type Shape } from '../desk/chart/drawings.ts';
import { shapeInk } from '../desk/chart/shapes.ts';
import { INKS } from '../desk/chart/studies.ts';
import { plotInk } from '../desk/look/chart.ts';
import type { Pen } from './study-way.ts';
import { tick } from './touch.ts';

/** First under the thumb. */
const DAILY: readonly Shape[] = ['line', 'level', 'hray', 'box', 'fib', 'measure'],
  /** Here Measure says both at once, the price and the time, and two more of it would only be in the way. What was drawn with them on the desk stands here too. */
  DESK: readonly Shape[] = ['prices', 'dates'],
  TOOLS = [...DAILY.map((shape) => toolOf(shape)!), ...SHAPES.filter((s) => !DAILY.includes(s.shape) && !DESK.includes(s.shape))];
const SHORT: Partial<Record<Shape, string>> = {
  line: 'Line',
  hray: 'H. ray',
  extended: 'Extended',
  vertical: 'Vertical',
  fib: 'Fib',
  extension: 'Fib ext.',
  profile: 'Profile',
  vwap: 'VWAP',
  long: 'Long',
  short: 'Short',
};
const Glyph = ({ d, wide }: { d: string; wide?: number }): JSX.Element => (
  <svg viewBox="0 0 24 24" aria-hidden style={wide ? { strokeWidth: wide * 1.6 } : undefined}>
    <path d={d} />
  </svg>
);
const DONE = 'M5 12.500l4.500 4.500L19 7.500',
  GONE = 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13';

export function DrawRow({ pen, done, tell }: { pen: Pen; done(): void; tell(since: number): void }): JSX.Element {
  const { stage, tool, take, one, writing, write, all } = pen,
    [lists, list] = useState(false);
  if (writing) return <Note key={writing.id} pen={pen} d={writing} done={() => write(null)} />;
  if (one) return <Picked pen={pen} d={one} tell={tell} />;
  const hidden = all.filter((d) => d.hidden).length;
  return (
    <>
      {lists && all.length ? <List pen={pen} shut={() => list(false)} /> : null}
      <div className="st-pen" role="toolbar" aria-label="Draw">
        <div className="shapes">
          {TOOLS.map((x) => (
            <button
              key={x.shape}
              type="button"
              aria-label={x.name}
              aria-pressed={tool === x.shape}
              onClick={() => {
                tick(4);
                list(false);
                take(tool === x.shape ? null : x.shape);
              }}
            >
              <Glyph d={x.icon} />
              {SHORT[x.shape] ?? x.name}
            </button>
          ))}
        </div>
        {all.length ? (
          <>
            <button
              type="button"
              aria-label={`Drawn here: ${all.length}`}
              aria-expanded={lists}
              aria-pressed={lists}
              onClick={() => {
                take(null);
                list(!lists);
              }}
            >
              <Glyph d={hidden ? GLYPHS.hidden : 'M8 5h13M8 12h13M8 19h13M3 5h1m-1 7h1m-1 7h1'} />
              {hidden ? `${hidden} hidden` : all.length}
            </button>
            <button type="button" onClick={() => stage.undo()}>
              <Glyph d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />
              Undo
            </button>
          </>
        ) : null}
        <button
          type="button"
          onClick={() => {
            take(null);
            done();
          }}
        >
          <Glyph d={DONE} />
          Done
        </button>
      </div>
    </>
  );
}
function Picked({ pen: { stage, write }, d, tell }: { pen: Pen; d: Drawing; tell(since: number): void }): JSX.Element {
  const now = restyled(d);
  return (
    <div className="st-pen" role="toolbar" aria-label="Drawing">
      <div>
        {INKS.filter((i) => i !== 'sand').map((i) => (
          <button
            key={i}
            type="button"
            className="dot"
            aria-label={i}
            aria-pressed={(d.ink ?? (isAnchor(d) ? 'lilac' : 'pale')) === i}
            onClick={() => {
              tick(4);
              stage.alter(d.id, { ink: i });
            }}
          >
            <i style={{ background: plotInk[i] }} />
          </button>
        ))}
        {lined(d) ? (
          <>
            <button type="button" aria-label={`Line style: ${now.name}`} onClick={() => stage.alter(d.id, now.dash)}>
              <Glyph d={now.icon} />
              {now.name}
            </button>
            <button type="button" aria-label={`Line width: ${now.wide}`} onClick={() => stage.alter(d.id, now.width)}>
              <Glyph d="M3 12h18" wide={now.wide} />
              Width {now.wide}
            </button>
          </>
        ) : null}
        {['text', 'level', 'hray', 'vertical'].includes(kindOf(d)) ? (
          <button type="button" onClick={() => write(d)}>
            <Glyph d="M5 6V4h14v2M12 4v16M9 20h6" />
            Words
          </button>
        ) : null}
        <button type="button" aria-pressed={!!d.locked} onClick={() => stage.alter(d.id, { locked: !d.locked })}>
          <Glyph d={d.locked ? GLYPHS.locked : GLYPHS.open} />
          {d.locked ? 'Unlock' : 'Lock'}
        </button>
        {isAnchor(d) ? (
          <>
            <button type="button" onClick={() => stage.alter(d.id, { bands: ((d.bands ?? 0) + 1) % (MOST_BANDS + 1) })}>
              <Glyph d="M3 8c6-4 12 4 18 0M3 16c6-4 12 4 18 0" />
              {d.bands ? `Bands ±${d.bands}σ` : 'Bands'}
            </button>
            <button type="button" onClick={() => tell(d.at[0]!.t)}>
              <Glyph d="M6 17V11a6 6 0 0 1 12 0v6l1.500 2h-15zM10 21h4" />
              Alert
            </button>
          </>
        ) : (
          <button type="button" onClick={() => stage.copy(d.id)}>
            <Glyph d={GLYPHS.copy} />
            Copy
          </button>
        )}
        <button type="button" onClick={() => stage.alter(d.id, { hidden: true })}>
          <Glyph d={GLYPHS.shown} />
          Hide
        </button>
        <button type="button" onClick={() => stage.drop(d.id)}>
          <Glyph d={GONE} />
          Remove
        </button>
      </div>
      <button type="button" onClick={() => stage.picked.set(null)}>
        <Glyph d={DONE} />
        Done
      </button>
    </div>
  );
}
/** Over the row, so that the chart above it shows at once what a press here does. */
function List({ pen: { stage, all }, shut }: { pen: Pen; shut(): void }): JSX.Element {
  const hidden = all.every((d) => d.hidden),
    locked = all.every((d) => d.locked);
  return (
    <div className="st-menu float st-drawn" role="group" aria-label="Drawn here">
      <div className="st-all">
        <button type="button" onClick={() => forAll(stage, hidden ? 'show' : 'hide')}>
          {hidden ? 'Show all' : 'Hide all'}
        </button>
        <button type="button" onClick={() => forAll(stage, locked ? 'unlock' : 'lock')}>
          {locked ? 'Unlock all' : 'Lock all'}
        </button>
        <button type="button" onClick={() => stage.redo()}>
          Redo
        </button>
      </div>
      {[...all].reverse().map((d) => {
        const its = toolOf(kindOf(d)),
          name = d.words || (its?.name ?? 'Drawing');
        return (
          <div className={d.hidden ? 'row hides' : 'row'} key={d.id}>
            <button
              type="button"
              onClick={() => {
                tick(4);
                stage.find(d.id);
                shut();
              }}
            >
              <span style={{ color: shapeInk(d) }}>
                <Glyph d={its?.icon ?? ''} />
              </span>
              <span className="it">
                <b>{name}</b>
                <small data-open>{stands(d, stage)}</small>
              </span>
            </button>
            <button
              type="button"
              aria-label={d.hidden ? `Show ${name}` : `Hide ${name}`}
              onClick={() => stage.alter(d.id, { hidden: !d.hidden })}
            >
              <Glyph d={d.hidden ? GLYPHS.hidden : GLYPHS.shown} />
            </button>
            <button
              type="button"
              aria-label={d.locked ? `Unlock ${name}` : `Lock ${name}`}
              onClick={() => stage.alter(d.id, { locked: !d.locked })}
            >
              <Glyph d={d.locked ? GLYPHS.locked : GLYPHS.open} />
            </button>
            <button type="button" aria-label={`Remove ${name}`} onClick={() => stage.drop(d.id)}>
              <Glyph d={GONE} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
function Note({ pen: { stage }, d, done }: { pen: Pen; d: Drawing; done(): void }): JSX.Element {
  const [text, type] = useState(d.words ?? ''),
    end = (): void => {
      const said = text.trim();
      if (said && said !== d.words) stage.alter(d.id, { words: said });
      else if (d.shape === 'text' && !d.words && !said) stage.drop(d.id);
      done();
    };
  return (
    <form
      className="st-pen note"
      onSubmit={(e) => {
        e.preventDefault();
        end();
      }}
    >
      <input
        autoFocus
        aria-label="Words on the chart"
        placeholder="Write a note"
        maxLength={80}
        enterKeyHint="done"
        value={text}
        onChange={(e) => type(e.target.value)}
      />
      <button type="submit">
        <Glyph d={DONE} />
        Done
      </button>
    </form>
  );
}
