// @vitest-environment happy-dom
import { act, StrictMode, type RefObject } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { useStillShown } from './still-shown';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('useStillShown', () => {
  it('is true during the first render, stays true while shown and turns false when the room goes', () => {
    const duringRender: boolean[] = [];
    let held: RefObject<boolean> | null = null;
    function Probe() {
      const shown = useStillShown();
      duringRender.push(shown.current);
      held = shown;
      return null;
    }
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() => root.render(<Probe />));
    expect(duringRender[0]).toBe(true);
    expect(held!.current).toBe(true);
    act(() => root.unmount());
    expect(held!.current).toBe(false);
  });

  it('is true again when React shows the room again (a strict-mode remount)', () => {
    let held: RefObject<boolean> | null = null;
    function Probe() {
      held = useStillShown();
      return null;
    }
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() =>
      root.render(
        <StrictMode>
          <Probe />
        </StrictMode>,
      ),
    );
    expect(held!.current).toBe(true);
    act(() => root.unmount());
    expect(held!.current).toBe(false);
  });
});
