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
import { MoreRoutes, SECTION_TABS } from './MoreRoutes';
import { MORE_ROUTES } from './more-room-routes';

const page = (path: string) =>
  renderToString(
    <SessionProvider>
      <MoreRoutes path={path} />
    </SessionProvider>,
  );

describe('More room sections and records (MC-order-01)', () => {
  it('shows a record with no data source as such, titled, with a way back to its room', () => {
    const html = page('/mining/workers/worker-9');
    expect(html).toContain('No details are shown for this record');
    expect(html).toContain('href="/mining"');
  });

  it('opens a Market listing by id on its own page, with a way back to the Market (MC-market-01)', () => {
    const html = page('/market/11111111-1111-4111-8111-111111111111');
    expect(html).toContain('Market listing');
    expect(html).not.toContain('No details are shown for this record');
    expect(html).toContain('href="/market"');
    expect(html).toContain('Back to the Market');
  });

  it('refuses a malformed id without looking anything up', () => {
    expect(page('/market/a%2Fb')).toContain('That address is not valid');
    expect(page('/token/governance/%E0%A4%A')).toContain('That address is not valid');
  });

  it('opens a section inside its room under its own title', () => {
    const html = page('/mining/workers');
    expect(html).toContain('Mining workers');
    expect(html).not.toContain('No details are shown for this record');
  });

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

  it('links Connect your assistant (/agents/connect) directly from /agents on load (J-agents-21)', () => {
    const html = page('/agents');
    expect(html).toContain('data-template="catalogue"');
    expect(html).toContain('href="/agents/connect"');
    expect(html).toContain('Connect your assistant');
  });

  it('keeps the honest "no customer route" panel for a path that is not a section or record', () => {
    expect(page('/market/a/b/c')).toContain('href="/more"');
  });

  it('labels every room of the set simulated under ?simulated=true, with a way to the live room', () => {
    for (const path of ['/predict', '/market', '/launch', '/token/governance', '/mining', '/blueprint', '/mining/workers']) {
      const html = page(`${path}?simulated=true&tab=x`);
      expect(html, path).toContain('data-paper="simulated"');
      expect(html, path).toContain('Simulated view');
      expect(html, path).toContain(`href="${path}?tab=x"`);
    }
  });

  it('draws /launch, /predict, /mining and /token on the catalogue template, each on its first section (#9566)', () => {
    const selected = (html: string) => [...html.matchAll(/aria-pressed="true"[^>]*>([^<]*)</g)].map((hit) => hit[1]);
    for (const [path, group, tab] of [
      ['/launch', 'Launch sections', 'Launches'],
      ['/mining', 'Mining sections', 'Overview'],
      ['/token', 'Token sections', 'Staking'],
    ] as const) {
      const html = page(path);
      expect(html, path).toContain('data-template="catalogue"');
      expect(html, path).toContain(`aria-label="${group}"`);
      expect(selected(html), path).toEqual([tab]);
    }
    // Signed out, /launch is the public catalogue with the shared sign-in panel above it (J-more-catalogue-01 #6).
    expect(page('/launch')).toContain('Sign in to continue');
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

  it('shows no simulated label without the flag, or on a room outside the set', () => {
    expect(page('/market')).not.toContain('data-paper');
    expect(page('/market?simulated=false')).not.toContain('data-paper');
    expect(page('/campaigns?simulated=true')).not.toContain('data-paper');
  });
});
