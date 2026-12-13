// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

const KEY = 'intafaced.customer.view.v1';

afterEach(() => {
  localStorage.clear();
  vi.resetModules();
});

describe('one layout: a device that once kept the Simple or Pro choice (project-state decision PR #4818)', () => {
  it.each(['pro', 'simple', 'dense'])('loads without it (%s) and keeps every other choice', async (layoutMode) => {
    localStorage.setItem(KEY, JSON.stringify({ layoutMode, hideBalances: true, displayCurrency: 'EUR' }));
    vi.resetModules();
    const { currentPreferences, savePreferences } = await import('../shared/preferences');
    expect(currentPreferences()).toMatchObject({ hideBalances: true, displayCurrency: 'EUR' });
    expect(currentPreferences()).not.toHaveProperty('layoutMode');
    savePreferences({ hideBalances: false, layoutMode } as never);
    expect(currentPreferences()).not.toHaveProperty('layoutMode');
    expect(JSON.parse(localStorage.getItem(KEY) ?? '{}')).toMatchObject({ hideBalances: false, displayCurrency: 'EUR' });
    expect(JSON.parse(localStorage.getItem(KEY) ?? '{}')).not.toHaveProperty('layoutMode');
  });
});
