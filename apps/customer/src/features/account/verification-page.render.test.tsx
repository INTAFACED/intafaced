// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error -- the look gate's TEST world is plain JS with no types; its answers are checked by each record's schema
import { TRPC } from '../../../tests/real-app/look-fixtures.mjs';

const USER = '00000000-0000-4000-8000-000000000001';
const answers = TRPC as Record<string, (input?: unknown) => unknown>;
const signedIn = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('../session/session', async (original) => ({
  ...(await original<object>()),
  useSession: () =>
    (signedIn.value ??= {
      userId: USER,
      session: { accessToken: 'TEST' },
      api: {
        canWrite: () => true,
        call: (record: { module: string; path: string }, input?: unknown) => {
          const answer = answers[`${record.module}:${record.path}`];
          return Promise.resolve(
            answer
              ? { ok: true, data: answer(input) }
              : { ok: false, status: 503, code: 'look_gate.no_services', message: 'TEST', reason: 'error' },
          );
        },
      },
    }),
}));

import { Verification } from './Verification';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
const tick = () =>
  act(async () => {
    for (let i = 0; i < 10; i++) await Promise.resolve();
  });
const press = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => (el as HTMLElement).click());
  await tick();
};
const button = (scope: ParentNode, name: RegExp) => [...scope.querySelectorAll('button')].find((b) => name.test(b.textContent ?? ''));
const dialog = () => document.querySelector('[role="dialog"]');
const closeDialog = () => press(dialog()?.querySelector('button[aria-label="Close"]'));

beforeEach(async () => {
  window.history.replaceState(null, '', '/verification');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<Verification />));
  for (let i = 0; i < 6; i++) await tick();
});
afterEach(() => {
  act(() => root?.unmount());
  host.remove();
});

describe('the drawn Verification screen', () => {
  it('draws the six drawn panels, in the drawn order, with nothing else on the page', () => {
    const heads = [...host.querySelectorAll('section.app-panel > .app-panel__head h2')].map((h) => h.textContent);
    expect(heads).toEqual([
      'Verification for the bank',
      'Capabilities',
      'Your documents',
      'What each level unlocks',
      'Guided verification',
      'Case history',
    ]);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('opens each undrawn part one tap away, in a sheet named for it, and keeps it in the address', async () => {
    const doors: Array<[RegExp, string, string]> = [
      [/^Trading/, 'Trading', '#trading'],
      [/^Restrictions on your account/, 'Restrictions on your account', '#restrictions'],
      [/^Proof of address/, 'Proof of address', '#poa'],
      [/Selfie and liveness/, 'Selfie and liveness', '#selfie'],
      [/^Start guided verification/, 'Guided verification', '#guided'],
      [/^Verify to unlock/, 'Ask for a level', '#request'],
      [/^All requests/, 'Your requests', '#records'],
    ];
    for (const [door, title, hash] of doors) {
      expect(button(host, door), String(door)).toBeTruthy();
      await press(button(host, door));
      expect(dialog()?.querySelector('h2')?.textContent).toBe(title);
      expect(window.location.hash).toBe(hash);
      await closeDialog();
      expect(dialog()).toBeNull();
      expect(window.location.hash).toBe('');
    }
  });

  it('asks for a level from its rung: the level chosen, the review in its own sheet, and Cancel back to the form', async () => {
    const full = host.querySelector('[data-testid="verification__rung"][data-level="full"]')!;
    await press(button(full, /^Verify to unlock$/));
    const level = dialog()!.querySelector('select') as HTMLSelectElement;
    expect([level.getAttribute('aria-label'), level.value]).toEqual(['Level to request', 'full']);
    const country = dialog()!.querySelector('input[name="kyc-country"]') as HTMLInputElement;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      set.call(country, 'DE');
      country.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press(button(dialog()!, /^Review request$/));
    expect(dialog()?.querySelector('h2')?.textContent).toBe('Review your request');
    expect(button(dialog()!, /^Submit this request$/)).toBeTruthy();
    await press(button(dialog()!, /^Cancel review$/));
    expect(dialog()?.querySelector('h2')?.textContent).toBe('Ask for a level');
  });
});
