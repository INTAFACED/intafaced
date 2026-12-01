// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useFocusOn } from './focus-on';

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
  document.querySelectorAll('[role="dialog"]').forEach((node) => node.remove());
});

function Probe({ news, shown = true, unlessDialog = false }: { news: number; shown?: boolean; unlessDialog?: boolean }) {
  const ref = useFocusOn<HTMLHeadingElement>(news, { unlessDialog });
  return (
    <>
      <button>elsewhere</button>
      {shown ? (
        <h2 tabIndex={-1} ref={ref}>
          heading
        </h2>
      ) : null}
    </>
  );
}
const heading = () => host.querySelector('h2');
const elsewhere = () => host.querySelector('button')!;

describe('useFocusOn', () => {
  it('focuses on new news only, not for no news or the same news again', () => {
    act(() => root.render(<Probe news={0} />));
    expect(document.activeElement).not.toBe(heading());
    act(() => root.render(<Probe news={1} />));
    expect(document.activeElement).toBe(heading());
    elsewhere().focus();
    act(() => root.render(<Probe news={1} />));
    act(() => root.render(<Probe news={1} shown={false} />));
    act(() => root.render(<Probe news={1} />));
    expect(document.activeElement).toBe(elsewhere());
    act(() => root.render(<Probe news={2} />));
    expect(document.activeElement).toBe(heading());
  });

  it('focuses an element that appears with its news, and leaves focus alone under a dialog', () => {
    act(() => root.render(<Probe news={1} shown={false} unlessDialog />));
    act(() => root.render(<Probe news={1} unlessDialog />));
    expect(document.activeElement).toBe(heading());
    elsewhere().focus();
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    act(() => root.render(<Probe news={2} unlessDialog />));
    expect(document.activeElement).toBe(elsewhere());
  });
});
