import { useState } from 'react';
import { SplitCell, SplitGrid } from '@intafaced/ui/lit';
import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { sharesOf, type Tree } from '../layouts';
import { Border } from './Border';
import type { Drag } from './panel-drag';

/**
 * A box for each panel, which its place in the columns takes in: the panel is drawn once into it, so it keeps what it holds
 * (an order half typed, a chart's drawings) when a panel is added, moved or removed beside it.
 * The order ticket has one box on every layout, so an order half typed or being signed stays.
 */
export function usePanelBoxes() {
  const [boxes] = useState(() => new Map<string, HTMLDivElement>());
  return (key: string) => {
    const box = boxes.get(key) ?? document.createElement('div');
    box.className = 'pd-box';
    box.dataset.box = key;
    boxes.set(key, box);
    return box;
  };
}

/**
 * The column with a panel below the window rests on its docked panels or on that panel, never between them with a strip
 * of it at the window's edge: a scroll that ends between them goes on the way it was going, unless what has the focus is
 * in one of them (a form a key opened and focused, which the browser scrolled towards): then it rests on that one, so the
 * focused field stays in view (issue 13830: Trade's positions sit just above its ticket below the window). While a
 * pointer is pressed in the column it waits for the pointer to let go, so a key is never carried away from under a press
 * (issue 14624).
 */
function restWhole(column: HTMLDivElement | null) {
  if (!column) return;
  let rested = column.scrollTop;
  // Whether the last move was the focus coming into the column rather than the person scrolling it.
  let byFocus = false;
  const focusIn = () => (byFocus = true);
  const scrolled = () => (byFocus = false);
  // A pointer held down in the column, and a rest owed for when it lets go.
  let pressed = false;
  let owed = false;
  const settle = () => {
    if (pressed) return void (owed = true);
    const end = column.scrollHeight - column.clientHeight;
    const at = column.scrollTop;
    if (at > 1 && at < end - 1) {
      const focused = byFocus ? document.activeElement : null;
      const [docked, under] = [...column.children];
      const top = docked?.contains(focused) ? 0 : under?.contains(focused) ? end : at > rested ? end : 0;
      column.scrollTo({ top });
    } else rested = at;
    byFocus = false;
  };
  const press = () => (pressed = true);
  const letGo = () => {
    pressed = false;
    // After the press's click, which follows the pointer's release in the same turn.
    if (owed) requestAnimationFrame(settle);
    owed = false;
  };
  column.addEventListener('scrollend', settle);
  column.addEventListener('focusin', focusIn);
  column.addEventListener('wheel', scrolled, { passive: true });
  column.addEventListener('touchmove', scrolled, { passive: true });
  column.addEventListener('pointerdown', press);
  window.addEventListener('pointerup', letGo);
  window.addEventListener('pointercancel', letGo);
  return () => {
    column.removeEventListener('scrollend', settle);
    column.removeEventListener('focusin', focusIn);
    column.removeEventListener('wheel', scrolled);
    column.removeEventListener('touchmove', scrolled);
    column.removeEventListener('pointerdown', press);
    window.removeEventListener('pointerup', letGo);
    window.removeEventListener('pointercancel', letGo);
  };
}

/** One part of the tree: a panel's place, or two parts with the border between them. */
export function Node({
  tree,
  root = false,
  below = null,
  box,
  drag,
  desk,
  setDesk,
  settle,
}: {
  tree: Tree;
  root?: boolean;
  /** The panel below the window: this part's last column scrolls down to it. */
  below?: DeskPanel | null;
  /** The box a panel is drawn in. */
  box: (panel: DeskPanel) => HTMLDivElement;
  drag: Drag | null;
  desk: DeskWorkspaceV2;
  setDesk: (next: DeskWorkspaceV2) => void;
  settle: (next: DeskWorkspaceV2) => void;
}) {
  const part = (inner: Tree) => <Node tree={inner} box={box} drag={drag} desk={desk} setDesk={setDesk} settle={settle} />;
  if (below && !(tree.kind === 'split' && tree.axis === 'cols'))
    return (
      <div className={root ? 'pd-column pd-frame' : 'pd-column'} data-testid={root ? 'perps-frame' : undefined} ref={restWhole}>
        <div className="pd-column-window">{part(tree)}</div>
        <div className="pd-column-window">{part({ kind: 'panel', panel: below })}</div>
      </div>
    );
  if (tree.kind === 'panel') {
    const held = box(tree.panel);
    return (
      <div
        className={root ? 'pd-slot pd-frame' : 'pd-slot'}
        data-testid={root ? 'perps-frame' : undefined}
        data-panel={tree.panel.id}
        data-drop={drag?.over?.id === tree.panel.id ? drag.over.to : undefined}
        ref={(el) => {
          if (el && held.parentNode !== el) el.replaceChildren(held);
        }}
      />
    );
  }
  const shares = sharesOf(tree);
  const cols = tree.axis === 'cols';
  return (
    <SplitGrid
      hairline
      className={root ? 'pd-frame' : 'pd-split'}
      cols={cols ? shares : [1]}
      rows={cols ? [1] : shares}
      data-testid={root ? 'perps-frame' : undefined}
      data-split={tree.path}
    >
      <SplitCell col={0} row={0}>
        {part(tree.a)}
      </SplitCell>
      <Border split={tree} desk={desk} setDesk={setDesk} settle={settle} />
      <SplitCell col={cols ? 1 : 0} row={cols ? 0 : 1}>
        <Node tree={tree.b} below={below} box={box} drag={drag} desk={desk} setDesk={setDesk} settle={settle} />
      </SplitCell>
    </SplitGrid>
  );
}
