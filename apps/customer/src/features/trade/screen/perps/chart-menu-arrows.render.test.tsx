// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { stepThroughMenu } from './chart-menu-arrows';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let box: HTMLDivElement;
let root: Root;

beforeEach(() => {
  box = document.createElement('div');
  document.body.append(box);
  root = createRoot(box);
  act(() =>
    root.render(
      <div role="dialog" tabIndex={-1} onKeyDown={stepThroughMenu}>
        <button>Trend line</button>
        <button disabled>Snap</button>
        <div hidden>
          <button>Kept out of sight</button>
        </div>
        <div>
          <button>Lines</button>
        </div>
        <input aria-label="Name" />
        <button>Delete</button>
      </div>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
});

const press = (key: string) =>
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
const on = () => document.activeElement!.textContent;

it('the arrows walk every key a trader can press in a chart menu, and round again', () => {
  box.querySelector<HTMLElement>('[role="dialog"]')!.focus();
  press('ArrowDown');
  expect(on()).toBe('Trend line');
  press('ArrowDown');
  expect(on()).toBe('Lines');
  press('ArrowDown');
  expect(on()).toBe('Delete');
  press('ArrowDown');
  expect(on()).toBe('Trend line');
  press('ArrowUp');
  expect(on()).toBe('Delete');
  press('Home');
  expect(on()).toBe('Trend line');
});

it('the arrows stay the text’s own while a name is being typed', () => {
  const field = box.querySelector('input')!;
  field.focus();
  press('ArrowUp');
  expect(document.activeElement).toBe(field);
});
