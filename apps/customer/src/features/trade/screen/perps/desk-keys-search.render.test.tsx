// @vitest-environment happy-dom
// The desk's Search key (the shortcuts sheet's "/"): alone it puts focus in the desk's market search, the chart's where
// the layout has one; typed inside a field it stays a slash, and with a dialog open it does nothing.
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useSearchKey } from './trading-keys';
import { savePreferences } from '../../../../shared/preferences';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Desk({ chart }: { chart: boolean }) {
  const room = useRef<HTMLDivElement>(null);
  useSearchKey(room);
  return (
    <div ref={room}>
      <input aria-label="Note" />
      <div className="pd-panel-search">
        <input aria-label="Panel search" />
      </div>
      {chart ? (
        <div className="pd-panel-search">
          <input aria-label="Chart search" className="chart-symbol" />
        </div>
      ) : null}
    </div>
  );
}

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

const press = (target: EventTarget, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent('keydown', { key: '/', bubbles: true, cancelable: true, ...init });
  act(() => void target.dispatchEvent(e));
  return e;
};
const named = (label: string) => host.querySelector<HTMLInputElement>(`[aria-label="${label}"]`)!;

describe("the desk's / key", () => {
  it("puts focus in the chart's market search, else the first panel's, ahead of the app bar's own / key", () => {
    // The app bar's search listens for / on the same window and was there first (app/TopSearch.tsx).
    const appBar = (e: KeyboardEvent) => {
      if (e.key === '/' && !e.defaultPrevented) named('Note').focus();
    };
    window.addEventListener('keydown', appBar);
    act(() => root.render(<Desk chart />));
    expect(press(document.body).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(named('Chart search'));
    act(() => root.render(<Desk chart={false} />));
    (document.activeElement as HTMLElement).blur();
    press(document.body);
    expect(document.activeElement).toBe(named('Panel search'));
    window.removeEventListener('keydown', appBar);
  });

  it('Ctrl or ⌘ with K puts focus in the same market search, from a field too, as the menu\'s "Search markets, Ctrl K" says (#13365)', () => {
    act(() => root.render(<Desk chart />));
    for (const init of [
      { key: 'k', ctrlKey: true },
      { key: 'K', metaKey: true },
      { key: 'k', metaKey: true },
    ]) {
      named('Note').focus();
      const e = press(named('Note'), init);
      expect(e.defaultPrevented, JSON.stringify(init)).toBe(true);
      expect(document.activeElement, JSON.stringify(init)).toBe(named('Chart search'));
    }
    named('Note').focus();
    expect(press(named('Note'), { key: 'k' }).defaultPrevented).toBe(false);
    expect(press(named('Note'), { key: 'k', ctrlKey: true, altKey: true }).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(named('Note'));
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    expect(press(named('Note'), { key: 'k', ctrlKey: true }).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(named('Note'));
    dialog.remove();
  });

  it('typed inside a field it is a slash, and with a modifier or a dialog open it does nothing', () => {
    act(() => root.render(<Desk chart />));
    named('Note').focus();
    expect(press(named('Note')).defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(named('Note'));
    named('Note').blur();
    expect(press(document.body, { ctrlKey: true }).defaultPrevented).toBe(false);
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    expect(press(document.body).defaultPrevented).toBe(false);
    expect(document.activeElement).not.toBe(named('Chart search'));
    dialog.remove();
  });

  it("with the desk's keys switched off, neither / nor Ctrl or ⌘ K moves to the search (#12966)", () => {
    act(() => root.render(<Desk chart />));
    savePreferences({ deskKeys: false });
    try {
      expect(press(document.body).defaultPrevented).toBe(false);
      for (const chord of [{ ctrlKey: true }, { metaKey: true }])
        expect(press(document.body, { key: 'k', code: 'KeyK', ...chord }).defaultPrevented).toBe(false);
      expect(document.activeElement).not.toBe(named('Chart search'));
    } finally {
      savePreferences({ deskKeys: true });
    }
    // On again, Ctrl K moves there.
    expect(press(document.body, { key: 'k', code: 'KeyK', ctrlKey: true }).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(named('Chart search'));
  });
});
