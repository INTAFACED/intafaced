// @vitest-environment happy-dom
import { act, type RefObject } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useCommitted } from './committed';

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

describe('useCommitted', () => {
  it('holds the value of the last committed render', () => {
    let seen: RefObject<{ label: string }> | null = null;
    const views: { label: string }[] = [];
    function Probe({ label }: { label: string }) {
      const view = { label };
      views.push(view);
      seen = useCommitted(view);
      return <p>{label}</p>;
    }
    act(() => root.render(<Probe label="a" />));
    expect(seen!.current).toBe(views.at(-1));
    act(() => root.render(<Probe label="b" />));
    expect(seen!.current.label).toBe('b');
    expect(seen!.current).toBe(views.at(-1));
  });
});
