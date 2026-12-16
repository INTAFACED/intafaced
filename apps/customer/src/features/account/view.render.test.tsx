// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TestSessionProvider } from '../session';
import { View } from './View';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const pendingApi = {
  call: () => new Promise(() => undefined),
  rest: (path: string) =>
    path === '/venue/status' ? Promise.resolve({ ok: true, data: { enabled: false, available: false } }) : new Promise(() => undefined),
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Settings (/view)', () => {
  // Catches: /view drifting from the drawn Settings screen: its head, its panels in order, its choices as native controls a
  // test finds by their labels, the dark-only theme, and Quick sizes one tap away in its sheet.
  it('is the drawn screen: Settings as its head, the drawn panels, each choice a native control by its label, and dark only', () => {
    act(() =>
      root.render(
        <TestSessionProvider value={{ userId: 'u-1', api: pendingApi }}>
          <View />
        </TestSessionProvider>,
      ),
    );
    const scope = host.querySelector('[data-system="app"]');
    expect(scope?.querySelector('h1')?.textContent).toBe('Settings');
    expect(
      [...(scope?.querySelectorAll('section.app-ledger-list:not(.app-panel) > .app-panel__head > h2') ?? [])].map((h) => h.textContent),
    ).toEqual(['General', 'Appearance', 'Money', 'Charts and trading', 'Notifications']);
    expect(scope?.querySelector('[role="group"][aria-label="Default view"]')).toBeNull();
    const named = (name: string) =>
      [...(scope?.querySelectorAll('[aria-labelledby]') ?? [])].find(
        (control) => scope?.querySelector('#' + CSS.escape(control.getAttribute('aria-labelledby') ?? ''))?.textContent === name,
      );
    for (const name of ['Display currency', 'Time zone', 'Language', 'Up colour']) expect(named(name)?.tagName, name).toBe('SELECT');
    for (const name of ['Hide balance values', 'Show working orders', 'Show old fills', 'Ask me to confirm before cancelling'])
      expect((named(name) as HTMLInputElement | undefined)?.type, name).toBe('checkbox');
    const theme = scope?.querySelector('[role="group"][aria-label="Theme"]');
    expect([...(theme?.querySelectorAll('button') ?? [])].map((b) => [b.textContent, b.disabled])).toEqual([
      ['Dark', false],
      ['Light', true],
      ['Match device', true],
    ]);
    // Catches: "Ask me to confirm before sending" drawn as a greyed dead switch: it is the drawn on switch, and pressing it
    // keeps it on and says why.
    const send = named('Ask me to confirm before sending') as HTMLInputElement | undefined;
    expect([send?.type, send?.checked, send?.disabled]).toEqual(['checkbox', true, false]);
    act(() => send?.click());
    expect(send?.checked).toBe(true);
    expect(scope?.querySelector('[data-testid="view-confirm-send-stays"]')?.textContent).toContain('Always on.');
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    const quickRow = scope?.querySelector<HTMLButtonElement>('[data-testid="view-quick-sizes-row"]');
    expect(quickRow).toBeTruthy();
    act(() => quickRow?.click());
    const sheet = host.querySelector('[role="dialog"]');
    expect(sheet?.querySelector('label')?.textContent).toContain('Quick sizes');
    expect([...(sheet?.querySelectorAll('button') ?? [])].some((b) => b.textContent === 'Save quick sizes')).toBe(true);
  });
});
