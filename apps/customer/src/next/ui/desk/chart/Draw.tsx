/** What stands under "Draw": the tools, the ones used daily at hand beside it, and what undoes them. */
import { useEffect, type ComponentProps, type KeyboardEvent } from 'react';
import { keys } from '../../../base/keys';
import { Icon, useStored } from '../core';
import { drawAsked } from './draw-asked';
import { Drop, Glyph, useSlot } from './Chart';
import { later } from '../../columns/later';
import type { Way } from '../doing';
import { forAll, GLYPHS } from './drawn-words';
import { SHAPES, toolOf, type Drawing, type Shape, type Tool } from './drawings';
import type { Stage } from './stage';

/** Everything under the button. It comes with the chart's other menus, right after the desk. */
export const DrawMenu = later<ComponentProps<typeof import('./Drops').DrawMenu>>(() => import('./Menus').then((it) => it.DrawMenu));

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

export function Draw({
  tool,
  hold,
  stage,
  drawings,
  w,
  turn,
  turns,
  stays,
  keepTool,
}: {
  stays: boolean;
  keepTool: (is: boolean) => void;
  /** Undo and redo, over everything that was done on this chart. */
  turn: (way: Way) => void;
  /** Whether there is a step that way. */
  turns: (way: Way) => boolean;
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
          <DrawMenu
            tool={tool}
            take={take}
            mine={mine}
            pin={pin}
            stage={stage}
            drawings={drawings}
            close={close}
            turn={turn}
            turns={turns}
            stays={stays}
            keepTool={keepTool}
          />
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
