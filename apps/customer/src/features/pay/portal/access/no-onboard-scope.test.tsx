import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestResourceProvider } from '../../../../shared/resource';
import { MerchantPortal } from '../MerchantPortal';
import { groups } from '../home-layout/groups';
import { TestSessionProvider } from '../../../session';

const ME = '33333333-3333-4333-8333-333333333333';
const forbidden = {
  status: 'failed' as const,
  failure: { ok: false as const, reason: 'forbidden' as const, message: 'Forbidden', code: 'FORBIDDEN' },
};
const resourceOverride = () => ({ resource: forbidden, reload: () => undefined });

const businessRooms = groups.flatMap((group) => group.items.map(([href]) => href));
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]!.replace(/&amp;/g, '&'));
const tabs = (html: string) => html.slice(html.indexOf('data-testid="plo-tabs"'), html.indexOf('data-testid="pp"'));

const draw = (path: string) =>
  renderToString(
    <TestSessionProvider value={{ api: {}, userId: ME }}>
      <TestResourceProvider value={resourceOverride}>
        <MerchantPortal path={path} />
      </TestResourceProvider>
    </TestSessionProvider>,
  );
const onPhone = () => {
  if (typeof window === 'undefined') vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
  else vi.stubGlobal('matchMedia', () => ({ matches: false }));
};

describe('a personal account with no business and no pay:onboard', () => {
  afterEach(() => vi.unstubAllGlobals());
  for (const path of ['/pay/onboarding', '/pay/onboarding/business', '/pay/merchant', '/pay/payments', '/pay/settings/notifications']) {
    it(`the business menu on ${path} offers only "Open a business account", and no business room`, () => {
      onPhone();
      const nav = tabs(draw(path));
      expect(nav).toContain('Open a business account');
      expect(hrefs(nav)).toEqual(['/pay/onboarding']);
      for (const room of businessRooms) expect(hrefs(nav)).not.toContain(room);
      expect(nav).not.toContain('plo-subtabs');
    });

    // Catches: the desktop drawing a menu beside the page whose only entry is the way in, or losing the way to set-up.
    it(`on desktop ${path} draws no one-entry menu, no business room, and still leads to set-up`, () => {
      const html = draw(path);
      expect(html).not.toContain('data-testid="plo-tabs"');
      expect(hrefs(html.slice(0, html.indexOf('data-testid="pp"')))).toEqual([]);
      expect(path.startsWith('/pay/onboarding') || hrefs(html).some((href) => href.startsWith('/pay/onboarding'))).toBe(true);
    });
  }

  for (const path of ['/pay/onboarding', '/pay/onboarding/business', '/pay/onboarding/verification', '/pay/onboarding/go-live']) {
    it(`setup on ${path} starts with turning on two-step sign-in, never a refusal or a raw reference`, () => {
      const out = renderToString(
        <TestSessionProvider value={{ api: {}, userId: ME }}>
          <TestResourceProvider value={resourceOverride}>
            <MerchantPortal path={path} />
          </TestResourceProvider>
        </TestSessionProvider>,
      );
      expect(out).toContain('First, turn on two-step sign-in');
      expect(out).toContain('href="/settings/security"');
      expect(out).not.toMatch(/You don’t have access|does not have access|Ask the account owner|Reference|Try again/);
    });
  }
});
