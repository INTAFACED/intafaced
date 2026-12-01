// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useRef, type RefObject } from 'react';
import { useAbortOnLeave } from './abort-on-leave';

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

it('aborts the request in flight when its owner changes and when the room goes, never while both stay', () => {
  let held: RefObject<AbortController | null> = { current: null };
  function Probe({ owner }: { owner: string }) {
    const request = useRef<AbortController | null>(null);
    held = request;
    useAbortOnLeave(request, owner);
    return null;
  }
  act(() => root.render(<Probe owner="a" />));
  const first = new AbortController();
  held.current = first;
  act(() => root.render(<Probe owner="a" />));
  expect(first.signal.aborted).toBe(false);
  act(() => root.render(<Probe owner="b" />));
  expect(first.signal.aborted).toBe(true);
  const second = new AbortController();
  held.current = second;
  unmount();
  expect(second.signal.aborted).toBe(true);
});
