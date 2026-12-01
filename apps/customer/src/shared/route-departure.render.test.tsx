// @vitest-environment happy-dom
import { act, type RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useRouteDeparture } from './route-departure';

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

it('calls the latest departure callback at each URL departure, and the leave callback once when the room goes', () => {
  const seen: string[] = [];
  function Probe({ label }: { label: string }) {
    useRouteDeparture(
      () => seen.push(`departed:${label}`),
      () => seen.push(`left:${label}`),
    );
    return null;
  }
  act(() => root.render(<Probe label="a" />));
  act(() => history.pushState(null, '', '/one'));
  act(() => root.render(<Probe label="b" />));
  act(() => history.pushState(null, '', '/two'));
  unmount();
  act(() => history.pushState(null, '', '/three'));
  expect(seen).toEqual(['departed:a', 'departed:b', 'left:b']);
});

it('says the room is shown from its first render until it goes', () => {
  const held: { shown: RefObject<boolean> | null } = { shown: null };
  const during: boolean[] = [];
  function Probe() {
    const shown = useRouteDeparture(() => undefined);
    held.shown = shown;
    during.push(shown.current);
    return null;
  }
  act(() => root.render(<Probe />));
  expect(during[0]).toBe(true);
  unmount();
  expect(held.shown?.current).toBe(false);
});
