// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useKept } from './kept';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
const renders: Array<string | null> = [];

beforeEach(() => {
  renders.length = 0;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function Shown({ value }: { value: string | null }) {
  const kept = useKept(value);
  renders.push(kept);
  return <p>{kept ?? 'none'}</p>;
}

it('shows the value while set and the last one while it is not, from the first render on', () => {
  act(() => root.render(<Shown value={null} />));
  expect(host.textContent).toBe('none');
  act(() => root.render(<Shown value="a" />));
  expect(host.textContent).toBe('a');
  act(() => root.render(<Shown value={null} />));
  expect(host.textContent).toBe('a');
  act(() => root.render(<Shown value="b" />));
  expect(host.textContent).toBe('b');
  expect(renders.every((r, i) => i === 0 || r !== null)).toBe(true);
});
