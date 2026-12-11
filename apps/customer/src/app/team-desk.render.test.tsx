import { describe, expect, it, vi } from 'vitest';

vi.mock('../shared/preferences', async (original) => {
  const real = await original<typeof import('../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { teamConsoleHref } from './TeamDesk';

describe('console address', () => {
  it('is read from the configured address and joined to the room path', () => {
    expect(teamConsoleHref('/ops', 'https://console.example.com')).toBe('https://console.example.com/ops');
    expect(teamConsoleHref('/platform', 'https://console.example.com/team/')).toBe('https://console.example.com/team/platform');
  });
  it('is absent when nothing is configured', () => {
    expect(teamConsoleHref('/ops', undefined)).toBeUndefined();
    expect(teamConsoleHref('/ops', '')).toBeUndefined();
  });
  it('refuses an unsafe address: plain http, embedded sign-in details, query or fragment, or junk', () => {
    expect(teamConsoleHref('/ops', 'http://console.example.com')).toBeUndefined();
    expect(teamConsoleHref('/ops', 'https://user:pw@console.example.com')).toBeUndefined();
    expect(teamConsoleHref('/ops', 'https://console.example.com/?token=1')).toBeUndefined();
    expect(teamConsoleHref('/ops', 'https://console.example.com/#x')).toBeUndefined();
    expect(teamConsoleHref('/ops', 'not a url')).toBeUndefined();
  });
  it('allows plain http only for a local dev server', () => {
    expect(teamConsoleHref('/ops', 'http://localhost:3100', true)).toBe('http://localhost:3100/ops');
    expect(teamConsoleHref('/ops', 'http://localhost:3100', false)).toBeUndefined();
    expect(teamConsoleHref('/ops', 'http://console.example.com', true)).toBeUndefined();
  });
});



