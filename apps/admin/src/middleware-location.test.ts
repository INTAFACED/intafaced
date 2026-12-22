import { NextRequest } from 'next/server';
import { NextURL } from 'next/dist/server/web/next-url';
import { afterEach, describe, expect, it } from 'vitest';
import { middleware } from './middleware';

const saved = { modules: process.env.ADMIN_MODULES, origin: process.env.ADMIN_ORIGIN };
afterEach(() => {
  for (const [key, value] of [
    ['ADMIN_MODULES', saved.modules],
    ['ADMIN_ORIGIN', saved.origin],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const paths = ['/', '/tools', '/ledger', '/support', '/jurisdiction', '/%74ools', '/%2574ools', '/accounts/%2e%2e/tools'];

describe('gate redirect survives Next adapter Location parsing', () => {
  for (const origin of [undefined, 'https://console.example']) {
    it(`ADMIN_ORIGIN=${origin ?? 'unset'}: every redirect Location parses without a base and lands on /accounts`, () => {
      process.env.ADMIN_MODULES = 'accounts';
      if (origin === undefined) delete process.env.ADMIN_ORIGIN;
      else process.env.ADMIN_ORIGIN = origin;
      for (const path of paths) {
        const res = middleware(new NextRequest(`http://admin.internal:3100${path}`));
        expect(res.status, path).toBe(307);
        const location = res.headers.get('location');
        expect(location, path).toBeTruthy();
        const parsed = new NextURL(location!, { headers: {} });
        expect(parsed.pathname, path).toBe('/accounts');
        expect(parsed.origin, path).toBe(origin ?? 'http://admin.internal:3100');
      }
    });
  }
});
