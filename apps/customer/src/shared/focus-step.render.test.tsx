// @vitest-environment happy-dom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useFocusStep } from './focus-step';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function Steps({ step, other = 0 }: { step: 'email' | 'code' | null; other?: number }) {
  const form = useRef<HTMLFormElement>(null);
  useFocusStep([step], () => (step ? form.current?.querySelector<HTMLInputElement>('input') : null));
  return (
    <>
      <button type="button" data-other={other}>
        elsewhere
      </button>
      {step ? (
        <form ref={form}>
          <input name={step} />
        </form>
      ) : null}
    </>
  );
}

const focused = () => {
  const active = document.activeElement;
  return active instanceof HTMLInputElement ? active.name : active?.tagName;
};

it('focuses the step that opens, on the first render and on each change, and nothing when there is none', () => {
  act(() => root.render(<Steps step={null} />));
  expect(focused()).toBe('BODY');
  act(() => root.render(<Steps step="email" />));
  expect(focused()).toBe('email');
  act(() => root.render(<Steps step="code" />));
  expect(focused()).toBe('code');
});

it('leaves focus where the person put it when nothing in the steps changed', () => {
  act(() => root.render(<Steps step="email" />));
  host.querySelector('button')!.focus();
  act(() => root.render(<Steps step="email" other={1} />));
  expect(focused()).toBe('BUTTON');
});
