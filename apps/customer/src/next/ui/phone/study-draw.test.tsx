// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { begun, did, stepFrom, type Drawings } from '../desk/chart/drawings.ts';
import { DrawRow } from './study-draw.tsx';
import type { PhoneStage } from './study-stage.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;

// Catches: an Undo that can be pressed after a reload and does nothing (#23780), and one that goes away with the only line, so that nothing brings it back.
it('offers Undo and Redo only while there is a step that way', async () => {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    line = (id: string) => begun(id, 'level', [{ t: 0, p: 100 }]),
    button = (name: string) =>
      [...box.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') ?? b.textContent)?.trim() === name);
  let all: Drawings = [line('before')];
  const go = (way: 'back' | 'ahead') => () => void (all = stepFrom(all, way) ?? all),
    stage = partial<PhoneStage>({ undo: go('back'), redo: go('ahead'), words: String }),
    draw = () =>
      act(async () =>
        root.render(
          <DrawRow
            pen={{ stage, tool: null, take: () => {}, one: null, writing: null, write: () => {}, all }}
            done={() => {}}
            tell={() => {}}
          />,
        ),
      ),
    change = (next: Drawings) => {
      did(all, next);
      all = next;
      return draw();
    },
    press = async (name: string) => {
      await act(async () => button(name)!.click());
      await draw();
    };
  // As it stands after a reload: one line, and no step that this page knows of.
  await draw();
  expect(button('Undo')!.disabled).toBe(true);
  await change([]);
  expect(button('Undo')!.disabled).toBe(false);
  await press('Undo');
  expect(all.map((d) => d.id)).toEqual(['before']);
  expect(button('Undo')!.disabled).toBe(true);
  await press('Drawn here: 1');
  expect(button('Redo')!.disabled).toBe(false);
  await change([...all, line('new')]);
  expect(button('Undo')!.disabled).toBe(false);
  expect(button('Redo')!.disabled).toBe(true);
  await act(async () => root.unmount());
});
