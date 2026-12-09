import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.stubGlobal('location', new URL('https://app.example.com/'));
// A room may tidy its own address while it renders; on the server there is no history to tidy.
vi.stubGlobal('history', { state: null, replaceState: () => undefined, pushState: () => undefined });
// The rooms render as a signed-out visitor (the app holds every room until the boot refresh answers, #8658), so a private
// section draws the sign-in panel, whose return link reads the address through a browser store; on the server it is `/`.
vi.mock('../../app/location', async (original) => {
  const real = await original<typeof import('../../app/location')>();
  return { ...real, useReturnLocation: () => '/', currentReturnLocation: () => '/' };
});

import { SessionProvider } from '../session';
import { MoreRoutes } from './MoreRoutes';

const page = (path: string) =>
  renderToString(
    <SessionProvider>
      <MoreRoutes path={path} />
    </SessionProvider>,
  );

describe('More room sections and records (MC-order-01)', () => {
  it("opens each section address on its own tab, not on the room's first one (Phantom 24 Oct)", () => {
    // A room on its Volt template names its open section as the current link of its section links; the others press a tab.
    const selected = (html: string) => [...html.matchAll(/aria-(?:pressed="true"|current="page")[^>]*>([^<]*)</g)].map((hit) => hit[1]);
    expect(selected(page('/mining'))).toEqual(['Overview']);
    for (const [path, tab] of [
      ['/mining/workers', 'Workers'],
      ['/mining/shares', 'Shares'],
      ['/mining/rewards', 'Rewards'],
      ['/mining/status', 'Pool status'],
      ['/launch/new', 'Issuer journey'],
      ['/launch/check', 'Pre-listing check'],
      ['/launch/requirements', 'Requirements'],
      ['/token/governance', 'Governance'],
      ['/token/economy', 'Economy'],
      ['/token/burn', 'Burn'],
    ] as const) {
      expect(selected(page(path)), path).toEqual([tab]);
    }
    expect(selected(page('/mining/workers?simulated=true'))).toEqual(['Workers']);
  });

  it("draws the launch rooms' section tabs in the room's section slot, full width, never inside a narrow step or reading column (#11454)", () => {
    for (const path of ['/launch/new', '/launch/check', '/launch/requirements']) {
      const html = page(path);
      const slot = html.indexOf('class="lt-room-section"');
      const tabs = html.indexOf('aria-label="Launch sections"');
      const firstRegion = html.indexOf('data-region=');
      expect(slot, path).toBeGreaterThan(-1);
      expect(tabs, path).toBeGreaterThan(slot);
      expect(tabs, path).toBeLessThan(firstRegion);
    }
  });

  it('keeps the hooks J-more-catalogue-15 #1 finds /predict by, and its blockers word for word', () => {
    const html = page('/predict');
    expect(html).toContain('data-template="catalogue"');
    for (const id of ['prediction-catalogue', 'prediction-blocker', 'prediction-room-review', 'prediction-ticket-blocker'])
      expect(html, id).toContain(`data-testid="${id}"`);
    expect(html).toContain('data-not-connected="owner.decision"');
    expect(html).toContain('Listed questions');
  });
});
