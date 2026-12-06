// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/**
 * The Balances choice on Statements and exports names its blocker before anything is pressed: svc-bank refuses every
 * past-balance snapshot (bank.statement_balances_unavailable), so the choice says it is unavailable, and why, where the
 * person picks it, not only after Download.
 */

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('../session', async (original) => {
  const real = await original<typeof import('../session')>();
  return { ...real, useSession: () => ({ api: { call: () => new Promise(() => undefined) }, userId: 'TEST-user', mode: 'Personal' }) };
});
vi.mock('./StatementDocuments', () => ({ StatementDocuments: () => null }));
import { StatementCentre } from './StatementCentre';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
});

it('the Balances choice says a past balance cannot be read in this build, before any press', () => {
  root = createRoot(host);
  act(() => root?.render(<StatementCentre />));
  expect(host.textContent).toContain('Balances');
  expect(host.textContent).toContain('Unavailable: this build cannot read a balance as it stood on a past day.');
});
