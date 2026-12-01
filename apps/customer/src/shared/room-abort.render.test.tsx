// @vitest-environment happy-dom
import { act, type RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useRoomAbort } from './room-abort';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  host.remove();
});

describe('useRoomAbort', () => {
  it('is live while the room is on screen, the same controller across renders, and aborted once it goes', () => {
    let alive: RefObject<AbortController | null> | null = null;
    function Room({ label }: { label: string }) {
      alive = useRoomAbort();
      return <p>{label}</p>;
    }
    act(() => root.render(<Room label="a" />));
    const first = alive!.current;
    expect(first).not.toBeNull();
    expect(first!.signal.aborted).toBe(false);
    act(() => root.render(<Room label="b" />));
    expect(alive!.current).toBe(first);
    act(() => root.unmount());
    expect(first!.signal.aborted).toBe(true);
  });
});
