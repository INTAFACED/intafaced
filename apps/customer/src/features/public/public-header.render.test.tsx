import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

const state: { session: { userId: string } | null; restoreFailed: boolean } = {
  session: null,
  restoreFailed: false,
};
vi.mock('../session', async (original) => {
  const real = await original<typeof import('../session')>();
  return { ...real, useSession: () => ({ ...state }) };
});

import { PublicHeader } from './PublicRoutes';

beforeEach(() => {
  vi.stubGlobal('location', { search: '', pathname: '/help', hash: '' });
  state.session = null;
  state.restoreFailed = false;
});

const PUBLIC_PATHS = ['/help', '/helpdetail', '/notice', '/about-us', '/invite', '/app', '/partner', '/lab'];

describe('public header follows the session', () => {
  it('offers a signed-in visitor their account, not Sign in', () => {
    state.session = { userId: '11111111-1111-4111-8111-111111111111' };
    for (const path of PUBLIC_PATHS) {
      const html = renderToString(<PublicHeader path={path} />);
      expect(html, path).toContain('href="/home"');
      expect(html, path).toContain('Open your account');
      expect(html, path).not.toContain('Sign in');
      expect(html, path).not.toContain('/login');
    }
  });

  it('still offers a signed-out visitor Sign in', () => {
    for (const path of PUBLIC_PATHS) {
      const html = renderToString(<PublicHeader path={path} />);
      expect(html, path).toContain('Sign in');
      expect(html, path).toContain('/login');
      expect(html, path).not.toContain('Open your account');
    }
  });

  it('points to the account, where Retry lives, when the session check could not reach the service', () => {
    state.restoreFailed = true;
    const html = renderToString(<PublicHeader path="/help" />);
    expect(html).toContain('href="/home"');
    expect(html).toContain('Open your account');
    expect(html).not.toContain('Sign in');
  });

  it('leaves Create account off an invitation, whose card carries it with the token, and keeps the invite elsewhere', () => {
    const token = '22222222-2222-4222-8222-222222222222';
    vi.stubGlobal('location', { search: `?token=${token}`, pathname: '/invite', hash: '' });
    const invite = renderToString(<PublicHeader path="/invite" />);
    expect(invite).not.toContain('public-signup');
    vi.stubGlobal('location', { search: `?invite=${token}`, pathname: '/help', hash: '' });
    const help = renderToString(<PublicHeader path="/help" />);
    expect(help).toContain(`href="/register?invite=${token}" class="public-signup"`);
  });
});
