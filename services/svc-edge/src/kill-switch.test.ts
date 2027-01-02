import { afterEach, describe, expect, it } from 'vitest';
import { MODULE_IDS } from '@intafaced/config';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServiceSigner } from '@intafaced/contracts/service-keys';
import { generateKeyPairSync } from 'node:crypto';
import { KillSwitchState, type SharedKillStore } from './kill-switch.js';
import { TradeStopTeller } from './trade-stop.js';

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

it('lets what an order at the exchange is be judged by svc-trade while trading is off, and nothing else of trading', () => {
  const state = new KillSwitchState();
  state.set('trade', true, 'TEST operator', 'a test of the switch');
  const said = (path: string, method = 'POST') => state.decide(path, method);
  expect([said('/api/v1/venue/prepare'), said('/api/v1/venue/submit')].map((one) => [one.refused, one.reason])).toEqual([
    [false, 'exits-only'],
    [false, 'exits-only'],
  ]);
  expect([said('/api/v1/orders'), said('/api/v1/venuesubmit'), said('/api/trade/trpc/dailyLoss.off')].every((one) => one.refused)).toBe(
    true,
  );
});

// Catches: several calls in one request, of which one harmless one carries the others past a module that is switched off.
it('lets several calls in one request through a stopped module only when each of them is a way out', () => {
  const state = new KillSwitchState();
  state.set('trade', true, OPERATOR, WHY);
  const refused = (calls: string) => state.decide(`/api/trade/trpc/${calls}`, 'POST').refused;
  expect(refused('orders.cancel,orders.cancelAll')).toBe(false);
  for (const calls of ['orders.cancel,orders.create', 'orders.create,orders.cancel', 'orders.cancel%2Corders.create'])
    expect(refused(calls), calls).toBe(true);
});

// Catches: a strategy or an order in parts that nobody can end while trading is off, and a start that comes in beside it.
it('lets what trades by itself be ended while trading is off, marked as a way out, and lets none of it start, go on or grow', () => {
  const state = new KillSwitchState();
  state.set('trade', true, 'TEST operator', 'a test of the switch');
  const said = (line: string) => {
    const [method = '', path = ''] = line.split(' ');
    return state.decide(path, method).reason;
  };
  const ends = [
    'POST /api/v1/quant/live-runs/r1/stop',
    'POST /api/v1/quant/live-runs/r1/liquidate',
    'POST /api/v1/algo/a1/cancel',
    'DELETE /api/v1/algo/orders/a1',
  ];
  const opens = [
    'POST /api/v1/quant/live-runs',
    'POST /api/v1/quant/live-runs/r1/submit',
    'POST /api/v1/quant/live-runs/r1/orders',
    'POST /api/v1/quant/live-runs/r1/orders/stop',
    'POST /api/v1/quant/live-runs/stop',
    'POST /api/v1/quant/live-deploy',
    'POST /api/v1/algo',
    'POST /api/v1/algo/orders',
    'PATCH /api/v1/algo/orders/a1',
  ];
  expect(ends.map(said)).toEqual(ends.map(() => 'exits-only'));
  expect(opens.map(said)).toEqual(opens.map(() => 'module-killed'));
});

it('tells svc-trade of the switch, again until it has heard, and of the way back', async () => {
  const state = new KillSwitchState();
  const told: boolean[] = [];
  let down = true;
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const x = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
  const signer = createServiceSigner({
    service: 'svc-edge',
    kid: 'svc-edge.a',
    privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url'),
    keyring: [{ kid: 'svc-edge.a', svc: 'svc-edge', use: 's2s', x }],
  });
  const fetchFn = (async (_url: unknown, init: RequestInit) => {
    if (down) throw new Error('TEST: away');
    told.push((JSON.parse(String(init.body)) as { stopped: boolean }).stopped);
    return new Response('{}');
  }) as typeof fetch;
  const teller = new TradeStopTeller({
    tradeUrl: 'http://svc-trade:4004',
    s2s: { signer, mode: 'keypair' },
    state,
    warn: () => undefined,
    fetchFn,
    now: () => 0,
  });
  state.set('trade', true, 'TEST operator', 'a test of the switch');
  await teller.look();
  down = false;
  await teller.look();
  await teller.look();
  state.set('trade', false, 'TEST operator', 'the test is over');
  await teller.look();
  expect(told).toEqual([true, false]);
});
