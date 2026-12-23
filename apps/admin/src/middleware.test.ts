import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it } from 'vitest';
import { middleware } from './middleware';

const original = process.env.ADMIN_MODULES;
afterEach(() => {
  if (original === undefined) delete process.env.ADMIN_MODULES;
  else process.env.ADMIN_MODULES = original;
});

const run = (path: string) => middleware(new NextRequest(`https://admin.example${path}`));

describe('admin middleware module gate', () => {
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
});
