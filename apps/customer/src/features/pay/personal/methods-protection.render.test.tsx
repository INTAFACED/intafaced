// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/**
 * Payment methods names the missing instrument encryption provider where details are saved: svc-p2p's health reports
 * instrumentKmsConfigured as false and nothing else, so the room says no provider protects saved payment details.
 */

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('./PaymentMethods', async (original) => {
  const real = await original<typeof import('./PaymentMethods')>();
  return { ...real, PaymentMethods: () => null };
});
import { MethodsRoom } from './MethodsRoom';
import type { PersonalPayApi } from '../pay-api';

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

it('says no instrument encryption provider protects saved payment details', () => {
  root = createRoot(host);
  act(() => root?.render(<MethodsRoom pay={{} as PersonalPayApi} userId="TEST-user" />));
  expect(host.querySelector('[data-testid="methods-protection-unset"]')?.textContent).toBe(
    'Payment details protection: not connected. No instrument encryption provider protects saved payment details in this build.',
  );
});
