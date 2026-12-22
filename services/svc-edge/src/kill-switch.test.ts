import { afterEach, describe, expect, it } from 'vitest';
import { MODULE_IDS } from '@intafaced/config';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KillSwitchState, resolvedPathname, type SharedKillStore } from './kill-switch.js';

const OPERATOR = '11111111-1111-4111-8111-111111111111';
const ownedDirectories: string[] = [];
function fixtureDir(prefix: string) {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  ownedDirectories.push(directory);
  return directory;
}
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

  it('allows DELETE /api/v1/positions/:id — the request reaches trade, which refuses it as cancel-not-close', () => {
    expect(state().decide('/api/v1/positions/8f3c1d2e-0000-4000-8000-000000000099', 'DELETE')).toMatchObject({
      module: 'trade',
      refused: false,
      reason: 'lets-the-user-out',
    });
  });

  it('allows the futures close routes so a kill does not trap margin', () => {
    expect(state().decide('/api/v1/positions/8f3c1d2e-0000-4000-8000-000000000099/close', 'POST')).toMatchObject({
      refused: false,
      reason: 'lets-the-user-out',
    });
    expect(state().decide('/api/v1/futures/positions/close-all', 'POST')).toMatchObject({
      refused: false,
      reason: 'lets-the-user-out',
    });
  });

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

describe('optional restart durability (EDGE_KILL_STATE_PATH)', () => {
  it('rehydrates killed modules from disk after a new process', () => {
    const dir = fixtureDir('edge-kill-');
    const path = join(dir, 'state.json');
    writeFileSync(path, `${JSON.stringify({ killed: [] })}\n`);
    const a = new KillSwitchState({ statePath: path });
    expect(a.isKilled('trade')).toBe(false);
    a.set('trade', true, OPERATOR, WHY);
    expect(a.isKilled('trade')).toBe(true);
    expect(JSON.parse(readFileSync(path, 'utf8')).killed).toEqual(expect.arrayContaining([expect.objectContaining({ module: 'trade' })]));

    const b = new KillSwitchState({ statePath: path });
    expect(b.isKilled('trade')).toBe(true);
    expect(b.decide('/api/v1/orders', 'POST')).toMatchObject({ refused: true, reason: 'module-killed' });
  });

  it('reports file durability as process-local, never multi-replica shared', () => {
    const dir = fixtureDir('edge-kill-');
    const path = join(dir, 'state.json');
    const d = new KillSwitchState({ statePath: path }).durability();
    expect(d.persistence).toBe('file');
    expect(d.multiReplicaShared).toBe(false);
    expect(d.note).toMatch(/§13|replica/i);
  });

  it('a missing, empty, or unreadable state file does not come back with every module ON, and a failed write does not drop the halt', () => {
    const expectHalted = (state: KillSwitchState) => {
      expect(state.disabledModules()).toEqual([...MODULE_IDS]);
      expect(state.decide('/api/v1/orders', 'POST')).toMatchObject({ refused: true, reason: 'module-killed' });
    };

    const missingDir = fixtureDir('edge-kill-');
    expectHalted(new KillSwitchState({ statePath: join(missingDir, 'missing.json') }));

    const emptyDir = fixtureDir('edge-kill-');
    const emptyPath = join(emptyDir, 'state.json');
    writeFileSync(emptyPath, '');
    expectHalted(new KillSwitchState({ statePath: emptyPath }));

    const blankDir = fixtureDir('edge-kill-');
    const blankPath = join(blankDir, 'state.json');
    writeFileSync(blankPath, '\n');
    expectHalted(new KillSwitchState({ statePath: blankPath }));

    const tornDir = fixtureDir('edge-kill-');
    const tornPath = join(tornDir, 'state.json');
    writeFileSync(tornPath, '{"killed":[{"module":"trade","reason":"incident halt"}');
    expectHalted(new KillSwitchState({ statePath: tornPath }));

    const shapelessDir = fixtureDir('edge-kill-');
    const shapelessPath = join(shapelessDir, 'state.json');
    writeFileSync(shapelessPath, '{}\n');
    expectHalted(new KillSwitchState({ statePath: shapelessPath }));

    const sealedDir = fixtureDir('edge-kill-');
    const sealedPath = join(sealedDir, 'state.json');
    writeFileSync(sealedPath, `${JSON.stringify({ killed: [] })}\n`);
    chmodSync(sealedPath, 0o000);
    try {
      expectHalted(new KillSwitchState({ statePath: sealedPath }));
    } finally {
      chmodSync(sealedPath, 0o644);
    }

    const durableDir = fixtureDir('edge-kill-');
    const durablePath = join(durableDir, 'state.json');
    const incident = `${JSON.stringify({ killed: [{ module: 'trade', reason: 'incident halt' }], updatedAt: '2026-07-30T00:00:00.000Z' }, null, 2)}\n`;
    writeFileSync(durablePath, incident);
    const live = new KillSwitchState({ statePath: durablePath });
    expect(live.isKilled('trade')).toBe(true);
    expect(live.isKilled('pay')).toBe(false);

    chmodSync(durablePath, 0o444);
    chmodSync(durableDir, 0o555);
    try {
      expect(() => live.set('pay', true, OPERATOR, WHY)).toThrow(/EACCES/);
    } finally {
      chmodSync(durableDir, 0o755);
      chmodSync(durablePath, 0o644);
    }

    expect(live.isKilled('trade')).toBe(true);
    expect(live.isKilled('pay')).toBe(false);
    expect(live.auditTrail().some((entry) => entry.module === 'pay')).toBe(false);
    expect(readFileSync(durablePath, 'utf8')).toBe(incident);

    const next = new KillSwitchState({ statePath: durablePath });
    expect(next.isKilled('trade')).toBe(true);
    expect(next.isKilled('pay')).toBe(false);
    expect(next.decide('/api/v1/orders', 'POST')).toMatchObject({ refused: true, reason: 'module-killed' });
  });
});

it('halts every module for corrupt rows rather than silently dropping them', () => {
  const path = join(fixtureDir('edge-corrupt-row-'), 'state.json');
  for (const killed of [
    [null],
    [[]],
    [{ module: 'unknown' }],
    [{ module: 'trade', reason: 123 }],
    [{ module: 'trade' }, { module: 'unknown' }],
  ]) {
    writeFileSync(path, JSON.stringify({ killed }));
    const state = new KillSwitchState({ statePath: path });
    expect(state.disabledModules()).toEqual(MODULE_IDS);
    expect(state.decide('/api/v1/orders', 'POST').refused).toBe(true);
    expect(state.decide('/api/v1/orders', 'GET').refused).toBe(false);
    expect(state.decide('/api/v1/orders/id', 'DELETE').refused).toBe(false);
  }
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

  it('leaves an ordinary path alone, including tRPC dots and a query string', () => {
    expect(resolvedPathname('/api/trade/trpc/orders.create')).toBe('/api/trade/trpc/orders.create');
    expect(resolvedPathname('/api/v1/orders?symbol=BTC/USDT')).toBe('/api/v1/orders');
    expect(resolvedPathname('/api/trade/trpc/orders.list?input=../..')).toBe('/api/trade/trpc/orders.list');
    expect(resolvedPathname('/api/trade/trpc/orders..list')).toBe('/api/trade/trpc/orders..list');
    expect(resolvedPathname('/health')).toBe('/health');
    expect(resolvedPathname('/admin/status')).toBe('/admin/status');
  });

  it('a traversal cannot reach a killed module through a live prefix', () => {
    const state = new KillSwitchState();
    state.set('identity', true, OPERATOR, WHY);

    expect(state.decide('/api/trade/../identity/trpc/auth.login', 'POST')).toMatchObject({ refused: false });
    expect(resolvedPathname('/api/trade/../identity/trpc/auth.login')).toBeNull();
  });
});

describe('a kill two entry servers share (TRD-0512)', () => {
  const sharedStore = () => {
    let stored: ReturnType<SharedKillStore['read']> = { killed: [] };
    return { read: () => stored, write: (next) => void (stored = next), lose: () => void (stored = null) } satisfies SharedKillStore & {
      lose(): void;
    };
  };

  it('a kill set on one refuses a new order on the other, and a cancel still passes', () => {
    const shared = sharedStore();
    const first = new KillSwitchState({ shared });
    const second = new KillSwitchState({ shared });
    first.set('trade', true, OPERATOR, WHY);
    expect(first.durability().multiReplicaShared).toBe(true);
    expect(second.decide('/api/v1/orders', 'POST')).toMatchObject({ module: 'trade', refused: true, reason: 'module-killed' });
    expect(second.decide('/api/trade/trpc/orders.cancel', 'POST')).toMatchObject({ refused: false, reason: 'lets-the-user-out' });
  });

  it('one that cannot read the shared state refuses new orders, and a cancel still passes', () => {
    const shared = sharedStore();
    const replica = new KillSwitchState({ shared });
    shared.lose();
    expect(replica.decide('/api/v1/orders', 'POST')).toMatchObject({ refused: true, reason: 'undecidable' });
    expect(replica.decide('/api/trade/trpc/orders.cancel', 'POST')).toMatchObject({ refused: false, reason: 'lets-the-user-out' });
  });
});
