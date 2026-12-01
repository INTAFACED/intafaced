// @vitest-environment happy-dom
import { act, type RefObject } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { useRouteDeparture } from './route-departure';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('useRouteDeparture', () => {
  it('tells the room each time the address moves, with the latest callback, and once more when it goes', () => {
    const told: string[] = [];
    let shown: RefObject<boolean> | null = null;
    const during: boolean[] = [];
    function Probe({ label }: { label: string }) {
      shown = useRouteDeparture(
        () => told.push(`depart:${label}`),
        () => told.push(`gone:${label}`),
      );
      during.push(shown.current);
      return null;
    }
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() => root.render(<Probe label="a" />));
    expect(during[0]).toBe(true);
    act(() => history.pushState(null, '', '/somewhere-else'));
    act(() => root.render(<Probe label="b" />));
    act(() => history.replaceState(null, '', '/somewhere-else#x'));
    expect(told).toEqual(['depart:a', 'depart:b']);
    act(() => root.unmount());
    expect(told).toEqual(['depart:a', 'depart:b', 'gone:b']);
    expect(shown!.current).toBe(false);
    // Gone, it hears no more departures.
    act(() => history.pushState(null, '', '/later'));
    expect(told).toHaveLength(3);
  });
});
