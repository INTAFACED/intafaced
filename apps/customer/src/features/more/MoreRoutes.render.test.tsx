import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.stubGlobal('location', new URL('https://app.example.com/'));
vi.stubGlobal('history', { state: null, replaceState: () => undefined, pushState: () => undefined });
vi.mock('../../app/location', async (original) => {
  const real = await original<typeof import('../../app/location')>();
  return { ...real, useReturnLocation: () => '/', currentReturnLocation: () => '/' };
});

import { SessionProvider } from '../session';
import { MoreRoutes, SECTION_TABS } from './MoreRoutes';
import { MORE_ROUTES } from './more-room-routes';

const page = (path: string) =>
  renderToString(
    <SessionProvider>
      <MoreRoutes path={path} />
    </SessionProvider>,
  );

describe('More room sections and records (MC-order-01)', () => {




  it("opens each section address on its own tab, not on the room's first one (Phantom 24 Oct)", () => {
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

  it("gives every tabbed room's section address a tab, so a new section cannot fall back to the first one", () => {
    for (const route of MORE_ROUTES) {
      if (route.kind !== 'part' || !(route.room in SECTION_TABS)) continue;
      const tabs: Record<string, string> = SECTION_TABS[route.room as keyof typeof SECTION_TABS];
      expect(tabs[route.pattern.split('/')[2] ?? ''], route.pattern).toBeTruthy();
    }
  });

  it("opens an agent's page for any id under /agents/, so one that isn't the person's gets the service's refusal there", () => {
    for (const path of ['/agents/TEST-not-a-record', '/agents/11111111-1111-4111-8111-111111111111']) {
      const html = page(path);
      expect(html, path).not.toContain('This destination has no customer route');
      expect(html, path).toContain('Your agent');
    }
    expect(page('/agents/team')).not.toContain('Your agent');
    expect(page('/agents/approvals')).not.toContain('Your agent');
    expect(page('/agents/new')).not.toContain('Your agent');
    expect(page('/agents/a/b')).toContain('This destination has no customer route');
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
