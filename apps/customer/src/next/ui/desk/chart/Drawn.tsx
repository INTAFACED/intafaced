/** What is drawn already: the bar over the one that is picked, and the list of all of them. */
import { useLayoutEffect, useRef } from 'react';
import { keys } from '../../../base/keys';
import { Icon, Tool } from '../core';
import { plotInk } from '../look/chart';
import { isAnchor, MOST_BANDS } from './anchors';
import { drawingKey, Glyph, useSlot } from './Chart';
import type { ForAll } from './draw-asked';
import { kindOf, toolOf, type Drawing, type Shape } from './drawings';
import { fullTime } from './scale';
import { shapeInk } from './shapes';
import type { Stage } from './stage';
import { INKS } from './studies';

const EYE = 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  LOCK = 'M6 11h12v9H6zM8.500 11V7.500a3.500 3.500 0 0 1 ';
export const GLYPHS = {
  shown: EYE,
  hidden: EYE + 'M4 3l16 18',
  locked: LOCK + '7 0V11',
  open: LOCK + '6.700-1',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
} as const;
const Press = ({ d, label, on, click }: { d: string; label: string; on?: boolean | undefined; click: () => void }) => (
  <button type="button" className={'tool' + (on ? ' active' : '')} aria-label={label} title={label} onClick={click}>
    <Glyph d={d} size={13} />
  </button>
);

const DASHES = [
  ['solid', 'Solid', 'M3 12h18'],
  ['dash', 'Dashed', 'M3 12h4M10 12h4M17 12h4'],
  ['dot', 'Dotted', 'M4 12h.01M9.300 12h.01M14.700 12h.01M20 12h.01'],
] as const;
/** What is made of lines. The others say a figure, and that has one look. */
const LINED: readonly Shape[] = [
  'line',
  'ray',
  'extended',
  'level',
  'hray',
  'vertical',
  'channel',
  'box',
  'fib',
  'extension',
  'pitchfork',
  'brush',
];
export const lined = (d: Drawing): boolean => LINED.includes(kindOf(d));
/** The style after this one, and the width after this one. */
export function restyled(d: Drawing): { name: string; icon: string; wide: 1 | 2 | 3; dash: Partial<Drawing>; width: Partial<Drawing> } {
  const i = Math.max(
      0,
      DASHES.findIndex(([dash]) => dash === d.dash),
    ),
    wide = d.wide ?? 1;
  return {
    name: DASHES[i]![1],
    icon: DASHES[i]![2],
    wide,
    dash: { dash: DASHES[(i + 1) % DASHES.length]![0] },
    width: { wide: ((wide % 3) + 1) as 1 | 2 | 3 },
  };
}

export function Picked({
  stage,
  drawings,
  write,
  asks,
}: {
  stage: Stage;
  drawings: readonly Drawing[];
  write: (d: Drawing) => void;
  asks?: ((el: Element, d: Drawing) => void) | undefined;
}) {
  const id = useSlot(stage.picked),
    d = drawings.find((x) => x.id === id),
    bar = useRef<HTMLDivElement>(null);
  // Below the names of the chart: a VWAP says its value there, and that is what somebody reads while they set it up.
  useLayoutEffect(() => {
    const names = bar.current?.parentElement?.querySelector<HTMLElement>('.legend:not(.lane)');
    if (bar.current && d) bar.current.style.top = isAnchor(d) && names ? names.offsetTop + names.offsetHeight + 4 + 'px' : '';
  });
  if (!d) return null;
  const now = restyled(d);
  return (
    <div
      ref={bar}
      className="picked"
      role="toolbar"
      aria-label="Drawing"
      onKeyDown={(e) => {
        // Undo can take away the selected drawing and its entire toolbar.
        if (drawingKey(e, stage)) stage.focus();
      }}
    >
      <span className="swatches">
        {INKS.map((i) => (
          <button
            type="button"
            key={i}
            aria-label={i}
            className={(d.ink ?? (isAnchor(d) ? 'lilac' : 'pale')) === i ? 'on' : ''}
            style={{ color: plotInk[i] }}
            onClick={() => stage.alter(d.id, { ink: i })}
          />
        ))}
      </span>
      {lined(d) && (
        <>
          <Press d={now.icon} label={`Line style: ${now.name}`} click={() => stage.alter(d.id, now.dash)} />
          <button
            type="button"
            className="tool"
            aria-label={`Line width: ${now.wide}`}
            title={`Line width: ${now.wide}`}
            onClick={() => stage.alter(d.id, now.width)}
          >
            <i className="stroke" style={{ height: now.wide }} />
          </button>
        </>
      )}
      {['text', 'level', 'hray', 'vertical'].includes(kindOf(d)) && <Tool name="edit" size={12} label="Words" click={() => write(d)} />}
      {asks && ['line', 'ray', 'extended', 'hray', 'channel', 'vwap'].includes(kindOf(d)) && (
        <button
          type="button"
          className="tool"
          aria-label="Alert me when the price meets it"
          title="Alert me when the price meets it"
          onClick={(e) => asks(e.currentTarget, d)}
        >
          <Icon name="clock" size={12} />
        </button>
      )}
      {isAnchor(d) ? (
        <button
          type="button"
          title="Standard deviation bands"
          onClick={() => stage.alter(d.id, { bands: ((d.bands ?? 0) + 1) % (MOST_BANDS + 1) })}
        >
          {d.bands ? `±${d.bands}σ` : 'Bands'}
        </button>
      ) : (
        <Press d={GLYPHS.copy} label="Copy" click={() => stage.copy(d.id)} />
      )}
      <Press
        d={GLYPHS.shown}
        label="Hide"
        click={() => {
          stage.alter(d.id, { hidden: true });
          stage.focus();
        }}
      />
      <Press
        d={d.locked ? GLYPHS.locked : GLYPHS.open}
        on={d.locked}
        label={d.locked ? 'Unlock' : 'Lock'}
        click={() => stage.alter(d.id, { locked: !d.locked })}
      />
      <Tool
        name="close"
        size={12}
        label="Remove"
        click={() => {
          stage.drop(d.id);
          stage.focus();
        }}
      />
    </div>
  );
}

export function forAll(stage: Stage, what: ForAll): void {
  if (what === 'remove') stage.dropAll();
  else if (what === 'hide' || what === 'show') stage.alterAll('hidden', what === 'hide');
  else stage.alterAll('locked', what === 'lock');
}
/** Where it stands, in as few figures as tell it from the next one. */
function stands(d: Drawing, stage: Stage): string {
  const kind = kindOf(d),
    [a, b] = d.at;
  if (!a) return '';
  if (['vertical', 'dates', 'profile', 'vwap', 'brush'].includes(kind)) return fullTime(a.t, false, Date.now());
  return toolOf(kind)?.spots === 1 || !b ? stage.words(a.p) : `${stage.words(a.p)} → ${stage.words(b.p)}`;
}
/** Everything drawn on this market, the newest first. */
export function DrawnList({ stage, drawings, close }: { stage: Stage; drawings: readonly Drawing[]; close: () => void }) {
  const count = drawings.length,
    hidden = drawings.every((d) => d.hidden),
    locked = drawings.every((d) => d.locked);
  return (
    <div role="group" aria-label="Drawn here" className="drawn">
      <div className="head">
        <h4>Drawn here</h4>
        <button type="button" onClick={() => forAll(stage, hidden ? 'show' : 'hide')}>
          {hidden ? 'Show all' : 'Hide all'}
        </button>
        <button type="button" onClick={() => forAll(stage, locked ? 'unlock' : 'lock')}>
          {locked ? 'Unlock all' : 'Lock all'}
        </button>
        <button
          type="button"
          title={keys('mod Z') + ' brings them back'}
          onClick={() => {
            stage.dropAll();
            close();
            stage.focus();
          }}
        >
          Remove all {count}
        </button>
      </div>
      {[...drawings].reverse().map((d) => {
        const tool = toolOf(kindOf(d)),
          name = tool?.name ?? 'Drawing';
        return (
          <div className={'line' + (d.hidden ? ' hides' : '')} key={d.id}>
            <button
              type="button"
              onClick={() => {
                stage.find(d.id);
                close();
                stage.focus();
              }}
            >
              <span style={{ color: shapeInk(d), display: 'flex' }}>
                <Glyph d={tool?.icon ?? ''} size={14} />
              </span>
              <span className="name">{d.words || name}</span>
              <small>{stands(d, stage)}</small>
            </button>
            <Press
              d={d.hidden ? GLYPHS.hidden : GLYPHS.shown}
              on={d.hidden}
              label={`${d.hidden ? 'Show' : 'Hide'} ${d.words || name}`}
              click={() => stage.alter(d.id, { hidden: !d.hidden })}
            />
            <Press
              d={d.locked ? GLYPHS.locked : GLYPHS.open}
              on={d.locked}
              label={`${d.locked ? 'Unlock' : 'Lock'} ${d.words || name}`}
              click={() => stage.alter(d.id, { locked: !d.locked })}
            />
            <Tool name="close" size={11} label={`Remove ${d.words || name}`} click={() => stage.drop(d.id)} />
          </div>
        );
      })}
    </div>
  );
}
