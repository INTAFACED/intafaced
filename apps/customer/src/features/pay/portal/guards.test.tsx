import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { newRequestId } from './model';

describe('request ids', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('throws without any crypto, never an all-zero id', () => {
    vi.stubGlobal('crypto', undefined);
    expect(() => newRequestId()).toThrow();
    vi.stubGlobal('crypto', {});
    expect(() => newRequestId()).toThrow();
  });
});
