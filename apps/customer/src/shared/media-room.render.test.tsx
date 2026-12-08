// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { useMediaRoomConnection, type HangUp } from './media-room';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('useMediaRoomConnection', () => {
  it('hangs up the connected room with its tracks stopped, and moves the count on, when the room goes', () => {
    const disconnect = vi.fn<HangUp['disconnect']>(() => Promise.resolve());
    let held: ReturnType<typeof useMediaRoomConnection<HangUp>> | null = null;
    function Probe() {
      held = useMediaRoomConnection<HangUp>();
      return null;
    }
    const root = createRoot(document.createElement('div'));
    act(() => root.render(<Probe />));
    const begun = ++held!.generation.current;
    held!.room.current = { disconnect };
    act(() => root.render(<Probe />));
    expect(disconnect).not.toHaveBeenCalled();
    act(() => root.unmount());
    expect(disconnect).toHaveBeenCalledWith(true);
    expect(held!.room.current).toBeNull();
    expect(held!.generation.current).not.toBe(begun);
  });

  it('goes quietly when nothing was connected', () => {
    let held: ReturnType<typeof useMediaRoomConnection<HangUp>> | null = null;
    function Probe() {
      held = useMediaRoomConnection<HangUp>();
      return null;
    }
    const root = createRoot(document.createElement('div'));
    act(() => root.render(<Probe />));
    expect(() => act(() => root.unmount())).not.toThrow();
    expect(held!.generation.current).toBe(1);
  });
});
