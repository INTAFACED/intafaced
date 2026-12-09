import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LaunchJourney } from './LaunchRooms';

// Server rendering has no browser store; read the stored preferences once.
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

// The signed-out overview inside Campaigns reads the session.
vi.mock('../session', async (original) => {
  const real = await original<typeof import('../session')>();
  const api = { query: () => new Promise(() => undefined), canWrite: () => true };
  return {
    ...real,
    useSession: () => ({ session: null }) as ReturnType<typeof real.useSession>,
    useApi: () => api as never,
  };
});

describe('rooms with no backing service', () => {
  it('Launch lays out seven issuer steps and blocks all but the check and the draft', () => {
    const html = renderToStaticMarkup(<LaunchJourney onTab={() => undefined} />);
    expect((html.match(/depth-step depth-step--/g) ?? []).length).toBe(7);
    expect((html.match(/depth-step--blocked/g) ?? []).length).toBe(5);
    expect(html).toContain('Blocked: issuance is on hold');
  });
});
