/** What stands under "Draw": the tools, the ones used daily at hand beside it, and what undoes them. */
import { useEffect, type ComponentProps, type KeyboardEvent } from 'react';
import { keys, MOD_WORDS } from '../../../base/keys';
import { Icon, useStored } from '../core';
import { drawAsked } from './draw-asked';
import { Drop, drawingKey, Glyph, useSlot } from './Chart';
import { extra } from '../../columns/later';
import { forAll, GLYPHS } from './drawn-words';
import { SHAPES, toolOf, type Drawing, type Shape, type Tool } from './drawings';
import type { Stage } from './stage';

const DrawnList = extra<ComponentProps<typeof import('./Drawn').DrawnList>>(() => import('./Drawn').then((it) => it.DrawnList));

export function useDrawAsked(box: string | undefined, stage: Stage | null, hold: (tool: Shape) => void): void {
  const asked = useSlot(drawAsked);
  useEffect(() => {
    if (!stage || !asked || asked.box !== box) return;
    drawAsked.set(null);
    if ('tool' in asked.ask) hold(asked.ask.tool);
    else forAll(stage, asked.ask.all);
    stage.focus();
  }, [asked, box, stage, hold]);
}
/** Alt and a letter takes a tool in hand. By the key and not by what it writes: with ⌥ a Mac writes another letter. */
export function toolKey(e: KeyboardEvent): Shape | undefined {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return undefined;
  return SHAPES.find((s) => s.key && e.code === 'Key' + s.key)?.shape;
}
/** What most charts are marked with. Whoever needs others pins them. */
const DAILY: readonly Shape[] = ['line', 'level', 'box', 'fib', 'measure'];
const GROUPS = [...new Set(SHAPES.map((s) => s.group))].map((name) => ({ name, all: SHAPES.filter((s) => s.group === name) }));

export function Draw({
  tool,
  hold,
  stage,
  drawings,
  w,
}: {
  tool: Shape | null;
  hold: (s: Shape | null) => void;
  stage: Stage | null;
  drawings: readonly Drawing[];
  w: number;
}) {
  const now = toolOf(tool),
    hidden = drawings.filter((d) => d.hidden).length,
    [mine, pin] = useStored<readonly string[]>('chart-tools', DAILY),
    // In the order of the menu, and without one that only a newer app has. As many as stand clear of the buttons around them.
    row = SHAPES.filter((s) => mine.includes(s.shape)).slice(
      0,
      Math.max(0, Math.floor((w - (w < 640 ? 545 : 595) - (hidden ? 25 : 0)) / 25)),
    );
  const take = (s: Tool) => hold(tool === s.shape ? null : s.shape),
    said = (s: Tool) => s.name + (s.key ? ` (${keys('alt ' + s.key)})` : '');
  return (
    <>
      <Drop
        say="Draw"
        kind="draws"
        on={!!now && !row.includes(now)}
        face={now && !row.includes(now) ? <Glyph d={now.icon} /> : w < 520 ? <Icon name="edit" size={13} /> : 'Draw'}
      >
        {(close) => (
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
            <p>{MOD_WORDS}: no snapping. Shift: straight or 45°.</p>
            <hr />
            <div className="two">
              <button type="button" onClick={() => stage?.undo()} onKeyDown={(e) => drawingKey(e, stage)}>
                <Glyph d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" size={14} />
                Undo<small>{keys('mod Z')}</small>
              </button>
              <button type="button" onClick={() => stage?.redo()} onKeyDown={(e) => drawingKey(e, stage)}>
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
        )}
      </Drop>
      {stage && hidden > 0 && w >= 440 && (
        <button
          type="button"
          className="icon"
          aria-label={`Show hidden drawings: ${hidden}`}
          title={`Show hidden drawings: ${hidden}`}
          onClick={() => forAll(stage, 'show')}
        >
          <Glyph d={GLYPHS.hidden} size={14} />
        </button>
      )}
      {row.map((s) => (
        <button
          key={s.shape}
          type="button"
          className={'icon' + (tool === s.shape ? ' active' : '')}
          aria-pressed={tool === s.shape}
          aria-label={s.name + ' tool'}
          aria-keyshortcuts={s.key && `Alt+${s.key}`}
          title={said(s)}
          onClick={() => {
            take(s);
            stage?.focus();
          }}
        >
          <Glyph d={s.icon} size={14} />
        </button>
      ))}
    </>
  );
}
