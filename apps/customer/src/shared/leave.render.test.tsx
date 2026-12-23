// @vitest-environment happy-dom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { useLeave } from './leave';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => host.remove());

it('runs the latest callback once, as the room leaves, while its refs still hold its elements', () => {
  const left: Array<{ label: string; field: string | null }> = [];
  function Room({ label }: { label: string }) {
    const field = useRef<HTMLInputElement>(null);
    useLeave(() => left.push({ label, field: field.current?.name ?? null }));
    return <input ref={field} name="secret" defaultValue="typed" />;
  }
  act(() => root.render(<Room label="a" />));
  act(() => root.render(<Room label="b" />));
  expect(left).toEqual([]);
  act(() => root.unmount());
  expect(left).toEqual([{ label: 'b', field: 'secret' }]);
});
