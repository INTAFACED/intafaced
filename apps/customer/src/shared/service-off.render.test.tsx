import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('./preferences', async (original) => {
  const real = await original<typeof import('./preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { NOT_CONNECTED_CODES, serviceOffCopy } from './service-off';

describe('the shared service-off notice (HM-shell-03)', () => {
  it('names an outside dependency for every allowlist code', () => {
    const { t } = serviceOffCopy.forLocale('en');
    for (const code of NOT_CONNECTED_CODES) expect(t(code), code).not.toBe(code);
  });
});
