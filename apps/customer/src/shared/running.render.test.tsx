// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useRunning, type Startable } from './running';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
let mounted = false;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  mounted = true;
});
afterEach(() => {
  if (mounted) act(() => root.unmount());
  host.remove();
});
function unmount() {
  act(() => root.unmount());
  mounted = false;
}

it('starts the service on mount, restarts a replaced one, and stops the last when the room goes', () => {
  const seen: string[] = [];
  const service = (name: string): Startable => ({ start: () => seen.push(`start:${name}`), stop: () => seen.push(`stop:${name}`) });
  const a = service('a');
  const b = service('b');
  function Probe({ running }: { running: Startable }) {
    useRunning(running);
    return null;
  }
  act(() => root.render(<Probe running={a} />));
  act(() => root.render(<Probe running={a} />));
  act(() => root.render(<Probe running={b} />));
  unmount();
  expect(seen).toEqual(['start:a', 'stop:a', 'start:b', 'stop:b']);
});
