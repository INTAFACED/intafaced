import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

vi.mock('../more', async (original) => {
  const real = await original<typeof import('../more')>();
  return { ...real, useSupportContact: () => ({ ...real.useSupportContact(), status: 'ready' as const }) };
});

const partnerDesk = vi.hoisted(() => ({ read: { ok: true, joinUrl: null, partnerTerms: null, revision: 0 } as const as unknown }));
vi.mock('./partner-settings', async (original) => {
  const real = await original<typeof import('./partner-settings')>();
  return {
    ...real,
    usePartnerSettings: () =>
      real.mergePartnerSettings(partnerDesk.read as Parameters<typeof real.mergePartnerSettings>[0], import.meta.env.VITE_JOIN_URL),
  };
});

import { SessionProvider } from '../session';
import { PasswordRecovery } from './PasswordRecovery';
import { PartnerPage } from './PartnerPage';

const html = (node: React.ReactNode) => renderToString(<SessionProvider>{node}</SessionProvider>);
const TEST_ADDRESS = 'support@example.test';
afterEach(() => {
  vi.unstubAllEnvs();
  partnerDesk.read = { ok: true, joinUrl: null, partnerTerms: null, revision: 0 };
});

describe('/findPwd', () => {
  vi.stubEnv('VITE_SUPPORT_EMAIL', TEST_ADDRESS);
  vi.unstubAllEnvs();

  it('says the support email is not set, with no mailto link and no address, when none is published', () => {
    for (const blank of [undefined, '', '   ', 'not an address']) {
      vi.stubEnv('VITE_SUPPORT_EMAIL', blank);
      const unset = html(<PasswordRecovery />);
      expect(unset).toContain('Support email is not set.');
      expect(unset).not.toContain('mailto:');
      expect(unset).not.toContain('@');
    }
  });
});

describe('/findPwd on the app design system (#15110)', () => {
  // Catches: /findPwd falling back to the old kit, or its fields losing their form names so the reset posts empty; the journeys read labels, not the scope or the name attribute FormData needs.
  it('draws the reset as an app panel with its three-step track, one lime key, and fields that keep their form names', () => {
    const page = html(<PasswordRecovery />);
    expect(page).toContain('data-system="app"');
    expect(page).toContain('aria-label="Reset steps"');
    expect(page).toContain('Step 1 of 3');
    expect(page.match(/app-key--lime/g)).toHaveLength(1);
    expect(page).toContain('name="email"');
    expect(page).toContain('Other ways back in');
    expect(page).not.toContain('lt-button');
  });
});

describe('other public pages', () => {
  it('points a partner enquiry at an email draft when no invitation address is configured, and never at a fake form', () => {
    vi.stubEnv('VITE_SUPPORT_EMAIL', TEST_ADDRESS);
    const page = html(<PartnerPage />);
    expect(page).toContain(`href="mailto:${TEST_ADDRESS}`);
    expect(page).toContain('/pay/merchant');
    expect(page).toContain('does not submit an application');
  });

  it('says the support email is not set on the partner page, with no mailto link, when none is published', () => {
    vi.stubEnv('VITE_SUPPORT_EMAIL', '');
    const page = html(<PartnerPage />);
    expect(page).toContain('Support email is not set');
    expect(page).not.toContain('mailto:');
    expect(page).toContain('Programme terms are not published.');
  });

  it("links the founders' join address and shows their programme terms when the outreach desk holds them", () => {
    vi.stubEnv('VITE_JOIN_URL', 'https://build.example.test');
    partnerDesk.read = { ok: true, joinUrl: 'https://join.example.test', partnerTerms: 'TEST terms\nsecond line', revision: 1 };
    const page = html(<PartnerPage />);
    expect(page).toContain('href="https://join.example.test/partner"');
    expect(page).not.toContain('build.example.test');
    expect(page).toContain('TEST terms');
    expect(page).not.toContain('Programme terms are not published');
  });

  it('keeps the build join address but says the terms could not be read when the outreach desk is unreachable', () => {
    vi.stubEnv('VITE_JOIN_URL', 'https://build.example.test');
    partnerDesk.read = { ok: false };
    const page = html(<PartnerPage />);
    expect(page).toContain('href="https://build.example.test/partner"');
    expect(page).toContain('The programme terms could not be read just now');
  });
});
