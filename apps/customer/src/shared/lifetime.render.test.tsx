// @vitest-environment happy-dom
import { act, useRef, type RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLifetime } from './lifetime';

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

describe('useLifetime', () => {
  it('aborts the request in flight when its owner changes and when the room goes, never while both stay', () => {
    const held: { request: RefObject<AbortController | null> } = { request: { current: null } };
    function Probe({ owner }: { owner: string }) {
      const request = useRef<AbortController | null>(null);
      held.request = request;
      useLifetime(() => request.current?.abort(), owner);
      return null;
    }
    act(() => root.render(<Probe owner="a" />));
    const first = new AbortController();
    held.request.current = first;
    act(() => root.render(<Probe owner="a" />));
    expect(first.signal.aborted).toBe(false);
    act(() => root.render(<Probe owner="b" />));
    expect(first.signal.aborted).toBe(true);
    const second = new AbortController();
    held.request.current = second;
    act(() => root.render(<></>));
    expect(second.signal.aborted).toBe(true);
  });
});
