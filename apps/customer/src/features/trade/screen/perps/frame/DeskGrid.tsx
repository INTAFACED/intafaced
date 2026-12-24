import { useState } from 'react';
import { SplitCell, SplitGrid } from '@intafaced/ui/lit';
import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { sharesOf, type Tree } from '../layouts';
import { Border } from './Border';
import { useDeskDrag } from './desk-drag';

export function usePanelBoxes() {
  const [boxes] = useState(() => new Map<string, HTMLDivElement>());
  return (key: string) => {
    let box = boxes.get(key);
    if (!box) {
      box = document.createElement('div');
      box.className = 'pd-box';
      box.dataset.box = key;
      boxes.set(key, box);
    }
    return box;
  };
}

function restWhole(column: HTMLDivElement | null) {
  if (!column) return;
  let rested = column.scrollTop;
  let byFocus = false;
  const focusIn = () => (byFocus = true);
  const scrolled = () => (byFocus = false);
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

function Slot({ id, root, held }: { id: string; root: boolean; held: HTMLDivElement }) {
  const { drag } = useDeskDrag();
  return (
    <div
      className={root ? 'pd-slot pd-frame' : 'pd-slot'}
      data-testid={root ? 'perps-frame' : undefined}
      data-panel={id}
      data-drop={drag?.over?.id === id ? drag.over.to : undefined}
      ref={(el) => {
        if (el && held.parentNode !== el) el.replaceChildren(held);
      }}
    />
  );
}

export function Node({
  tree,
  root = false,
  below = null,
  box,
  desk,
  setDesk,
  settle,
}: {
  tree: Tree;
  root?: boolean;
  below?: DeskPanel | null;
  box: (panel: DeskPanel) => HTMLDivElement;
  desk: DeskWorkspaceV2;
  setDesk: (next: DeskWorkspaceV2) => void;
  settle: (next: DeskWorkspaceV2) => void;
}) {
  const part = (inner: Tree) => <Node tree={inner} box={box} desk={desk} setDesk={setDesk} settle={settle} />;
  if (below && !(tree.kind === 'split' && tree.axis === 'cols'))
    return (
      <div className={root ? 'pd-column pd-frame' : 'pd-column'} data-testid={root ? 'perps-frame' : undefined} ref={restWhole}>
        <div className="pd-column-window">{part(tree)}</div>
        <div className="pd-column-window">{part({ kind: 'panel', panel: below })}</div>
      </div>
    );
  if (tree.kind === 'panel') return <Slot id={tree.panel.id} root={root} held={box(tree.panel)} />;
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
        <Node tree={tree.b} below={below} box={box} desk={desk} setDesk={setDesk} settle={settle} />
      </SplitCell>
    </SplitGrid>
  );
}
