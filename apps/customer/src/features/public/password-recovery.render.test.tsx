import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestResourceProvider, type Resource } from '../../shared/resource';
import { SessionProvider } from '../session';
import { PasswordRecovery } from './PasswordRecovery';
import { PartnerPage } from './PartnerPage';
import { PublicRoutes } from './PublicRoutes';

type PartnerDeskRead = { ok: true; joinUrl: string | null; partnerTerms: string | null; revision: number } | { ok: false };
const partnerDesk: { read: PartnerDeskRead } = { read: { ok: true, joinUrl: null, partnerTerms: null, revision: 0 } };
const emptySupport = { email: null, phone: null, chatHours: null, replyTime: null };
const reload = () => undefined;

const partnerResource = (): Resource<unknown> =>
  partnerDesk.read.ok
    ? {
        status: 'ready',
        data: { joinUrl: partnerDesk.read.joinUrl, partnerTerms: partnerDesk.read.partnerTerms, revision: partnerDesk.read.revision },
      }
    : { status: 'failed', failure: { ok: false, reason: 'unreachable', message: 'unreachable' } };

const loadingResult = { resource: { status: 'loading' as const }, reload };
const html = (node: React.ReactNode) =>
  renderToString(
    <SessionProvider>
      <TestResourceProvider
        value={<T,>(_load: unknown, key: string) => {
          if (key === 'support-contact-channels') return { resource: { status: 'ready', data: emptySupport } as Resource<T>, reload };
          if (typeof key === 'string' && key.startsWith('partner-settings:')) return { resource: partnerResource() as Resource<T>, reload };
          return loadingResult;
        }}
      >
        {node}
      </TestResourceProvider>
    </SessionProvider>,
  );
const TEST_ADDRESS = 'support@example.test';
afterEach(() => {
  vi.unstubAllEnvs();
  partnerDesk.read = { ok: true, joinUrl: null, partnerTerms: null, revision: 0 };
});

const text = (markup: string) => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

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

  // Catches: anything not in the drawing coming back onto /findPwd, a drawn row leaving it, or a link with no token still offering Recover.
  it('holds the drawn panels and rows and nothing else, and says a link with nothing in it does not work', () => {
    const page = text(html(<PublicRoutes path="/findPwd" SharedResult={() => null} />));
    for (const drawn of [
      'Use a passkey',
      'Sign in with a code',
      'I lost my authenticator',
      'I forgot my handle',
      'I cannot sign in',
      'Someone else got in?',
      'My account is compromised',
      'Official channels',
      'What a reset does',
    ])
      expect(page).toContain(drawn);
    for (const undrawn of ['Locked out? A person can help', 'How it works', 'Support email', 'Your money. Your decisions.'])
      expect(page).not.toContain(undrawn);
    const dead = text(html(<PasswordRecovery search="?at=recovery-link" />));
    expect(dead).toContain('This link doesn’t work');
    expect(dead).toContain('Send a new link');
    expect(dead).not.toContain('Other ways back in');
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
