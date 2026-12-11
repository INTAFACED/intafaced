import { afterEach, describe, expect, it } from 'vitest';
import { rmSync } from 'node:fs';
import { KillSwitchState, resolvedPathname } from './kill-switch.js';

const OPERATOR = '11111111-1111-4111-8111-111111111111';
const ownedDirectories: string[] = [];
afterEach(() => {
  for (const directory of ownedDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

const WHY = 'incident 2026-07-30, book quoting stale prices';

describe('a killed market still lets users out through the REST contract', () => {
  const state = () => {
    const s = new KillSwitchState();
    s.set('trade', true, OPERATOR, WHY);
    return s;
  };

  it('allows cancelling one futures order so a kill does not trap it (#10017)', () => {
    expect(state().decide('/api/v1/futures/orders/8f3c1d2e-0000-4000-8000-000000000042', 'DELETE')).toMatchObject({
      module: 'trade',
      refused: false,
      reason: 'lets-the-user-out',
    });
    expect(state().decide('/api/v1/futures/orders', 'POST')).toMatchObject({ refused: true, reason: 'module-killed' });
    expect(state().decide('/api/v1/futures/orders/split', 'POST')).toMatchObject({ refused: true, reason: 'module-killed' });
  });
});

describe('resolvedPathname — the guard and the proxy must agree', () => {
  it('refuses a dot segment in the raw target before normalising, so no check reads one path and the proxy another (#12398)', () => {
    expect(resolvedPathname('/api/trade/../identity/trpc/auth.login')).toBeNull();
    expect(resolvedPathname('/api/v1/../identity/trpc/auth.login')).toBeNull();
    expect(resolvedPathname('/api/trade/./orders')).toBeNull();
    expect(resolvedPathname('/api/trade/%2e%2e/identity/trpc/auth.login')).toBeNull();
    expect(resolvedPathname('/api/trade/%2E%2E/identity/trpc/auth.login')).toBeNull();
    expect(resolvedPathname('/api/trade/.%2e/identity/trpc/auth.login')).toBeNull();
    expect(resolvedPathname('/api/trade/%2e/orders')).toBeNull();
    expect(resolvedPathname('/api/trade/..')).toBeNull();
    expect(resolvedPathname('/api/trade/..\\identity/trpc/auth.login')).toBeNull();
    expect(resolvedPathname('/api/trade/..?x=1')).toBeNull();
    expect(resolvedPathname('http://edge.invalid/api/trade/../identity/trpc/auth.login')).toBeNull();
  });
});
