import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it } from 'vitest';
import { middleware } from './middleware';

const original = process.env.ADMIN_MODULES;
afterEach(() => {
  if (original === undefined) delete process.env.ADMIN_MODULES;
  else process.env.ADMIN_MODULES = original;
});

const run = (path: string) => middleware(new NextRequest(`https://admin.example${path}`));
const passes = (res: Response) => res.headers.get('x-middleware-next') === '1';

describe('admin middleware module gate', () => {
  it('unset: every page and API passes through', () => {
    delete process.env.ADMIN_MODULES;
    for (const path of ['/', '/accounts', '/tools', '/api/kill-switch', '/api/operator-tools', '/api/accounts']) {
      expect(passes(run(path))).toBe(true);
    }
  });

  it('ADMIN_MODULES=accounts: Account controls, login and session still work', () => {
    process.env.ADMIN_MODULES = 'accounts';
    for (const path of ['/accounts', '/accounts/', '/login', '/api/accounts', '/api/session', '/api/session/passkey']) {
      expect(passes(run(path)), path).toBe(true);
    }
  });

  it('ADMIN_MODULES=accounts: / redirects to /accounts and other pages redirect too', () => {
    process.env.ADMIN_MODULES = 'accounts';
    for (const path of ['/', '/jurisdiction', '/ledger', '/tools', '/tools/x']) {
      const res = run(path);
      expect(res.status, path).toBe(307);
      expect(new URL(res.headers.get('location')!).pathname).toBe('/accounts');
    }
  });

  it('ADMIN_MODULES=accounts: other APIs return 404', async () => {
    process.env.ADMIN_MODULES = 'accounts';
    for (const path of ['/api/crm', '/api/kill-switch', '/api/ledger-freeze', '/api/operator-tools', '/api/support']) {
      const res = run(path);
      expect(res.status, path).toBe(404);
      expect(await res.json()).toEqual({ error: 'not_found' });
    }
  });

  it('ADMIN_MODULES=accounts: the trade desk page redirects and its APIs return 404', async () => {
    process.env.ADMIN_MODULES = 'accounts';
    for (const path of ['/trade-ops', '/trade-ops/orders']) {
      const res = run(path);
      expect(res.status, path).toBe(307);
      expect(new URL(res.headers.get('location')!).pathname).toBe('/accounts');
    }
    for (const path of ['/api/trade-ops/approvals', '/api/trade-ops/kill-switch']) {
      const res = run(path);
      expect(res.status, path).toBe(404);
      expect(await res.json()).toEqual({ error: 'not_found' });
    }
    process.env.ADMIN_MODULES = 'accounts,tradeops';
    expect(passes(run('/trade-ops'))).toBe(true);
    expect(passes(run('/api/trade-ops/approvals'))).toBe(true);
  });

  it('a module listed in the env stays on, an unlisted one is off', () => {
    process.env.ADMIN_MODULES = 'accounts,ledger';
    expect(passes(run('/ledger'))).toBe(true);
    expect(passes(run('/api/ledger-freeze'))).toBe(true);
    expect(run('/tools').status).toBe(307);
    expect(run('/api/operator-tools').status).toBe(404);
  });

  it('the redirect uses the public ADMIN_ORIGIN, not the internal host Next sees', () => {
    process.env.ADMIN_MODULES = 'accounts';
    process.env.ADMIN_ORIGIN = 'https://console.example';
    try {
      expect(run('/tools').headers.get('location')).toBe('https://console.example/accounts');
    } finally {
      delete process.env.ADMIN_ORIGIN;
    }
  });

  it('nothing enabled: pages 404 instead of redirecting in a loop', () => {
    process.env.ADMIN_MODULES = 'bogus';
    expect(run('/accounts').status).toBe(404);
    expect(run('/api/accounts').status).toBe(404);
    expect(passes(run('/login'))).toBe(true);
  });

  it('ADMIN_MODULES=accounts: percent-encoded paths cannot reach a disabled page', () => {
    process.env.ADMIN_MODULES = 'accounts';
    for (const path of [
      '/%74ools',
      '/%6Cedger',
      '/%73upport',
      '/%73upport/x',
      '/%2574ools',
      '/%252574ools',
      '/%2Ftools',
      '/accounts/%2e%2e/tools',
      '/%6Aurisdiction',
    ]) {
      const res = run(path);
      expect(res.status, path).toBe(307);
      expect(new URL(res.headers.get('location')!).pathname, path).toBe('/accounts');
    }
  });

  it('ADMIN_MODULES=accounts: encoded API paths are refused with the same 404', async () => {
    process.env.ADMIN_MODULES = 'accounts';
    for (const path of ['/api/%73upport', '/api/operator%2Dtools', '/api/%2573upport', '/%61pi/support', '/%2561pi/ledger-freeze']) {
      const res = run(path);
      expect(res.status, path).toBe(404);
      expect(await res.json()).toEqual({ error: 'not_found' });
    }
  });

  it('ADMIN_MODULES=accounts: a malformed percent sequence is refused outright', () => {
    process.env.ADMIN_MODULES = 'accounts';
    for (const path of ['/%', '/tools%', '/%E0%A4%A', '/accounts/%zz', '/api/accounts%']) expect(run(path).status, path).toBe(404);
  });

  it('ADMIN_MODULES=accounts: encoded forms of the allowed paths still pass', () => {
    process.env.ADMIN_MODULES = 'accounts';
    for (const path of ['/accounts', '/%61ccounts', '/login', '/api/session', '/api/accounts', '/api/%61ccounts/holds']) {
      expect(passes(run(path)), path).toBe(true);
    }
  });

  it('with no gate configured, encoded and malformed paths are left to Next', () => {
    delete process.env.ADMIN_MODULES;
    for (const path of ['/%74ools', '/tools%']) expect(passes(run(path)), path).toBe(true);
  });
});
