import assert from 'node:assert/strict';
import test from 'node:test';
import { tsImport } from 'tsx/esm/api';
import { betaPaths, stackEnv } from './beta-host.mjs';
import wsService from '../scripts/local-stack-services/ws.mjs';

const { PerIpGuard, PER_IP_CAP, IP_BANNED } = await tsImport('../../services/svc-ws/src/per-ip.ts', import.meta.url);

const TESTERS = 50;
const TABS_EACH = 4;
const MOST_SOCKETS_A_TAB_OPENS = 2;
const ROOM = TESTERS * TABS_EACH * MOST_SOCKETS_A_TAB_OPENS;
const WAVE = 2 * ROOM;

function betaWsEnv() {
  const before = { ...process.env };
  try {
    Object.assign(process.env, stackEnv(betaPaths('/home/x'), {}, false));
    return wsService({
      c: () => ({}),
      secrets: {},
      urlOf: () => 'http://127.0.0.1:1',
      PORTS: {},
      CUSTOMER_ORIGIN: 'http://localhost:6210',
      CUSTOMER_LOCALHOST_ORIGIN: 'http://localhost:6210',
      PUBLIC_ORIGIN: 'https://beta.intafaced.com',
    }).env();
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k];
    Object.assign(process.env, before);
  }
}

const int = (v) => (v === undefined || v === '' ? undefined : Number(v));

test('the beta lets a room of 50 testers on one network open every socket their tabs can, and reconnect all at once with no refusal and no ban', () => {
  const env = betaWsEnv();
  let now = 1_000_000;
  const guard = new PerIpGuard(
    {
      maxConnections: int(env.WS_PER_IP_MAX_CONNECTIONS),
      stormsBeforeBan: int(env.WS_PER_IP_STORMS_BEFORE_BAN),
      banSeconds: int(env.WS_PER_IP_BAN_SECONDS),
    },
    () => now,
  );
  assert.equal(guard.banEnabled, true, 'the beta keeps the storm ban on');
  const room = '203.0.113.7';
  const open = [];
  for (let i = 0; i < ROOM; i += 1) {
    const a = guard.admit(room);
    assert.equal(a.ok, true, `socket ${i + 1} of the room's ${ROOM} was refused ${a.code}`);
    open.push(a);
  }
  now += 1_000;
  const again = [];
  for (let i = 0; i < ROOM; i += 1) {
    const a = guard.admit(room);
    assert.equal(a.ok, true, `reconnect ${i + 1} of ${ROOM} was refused ${a.code}`);
    again.push(a);
  }
  for (const a of open) a.release();
  now += 1_000;
  for (let i = 0; i < ROOM; i += 1) {
    const a = guard.admit(room);
    assert.notEqual(a.ok === false && a.code, IP_BANNED, 'the room was banned');
    assert.notEqual(a.ok === false && a.code, PER_IP_CAP, `the second wave's socket ${i + 1} was refused`);
    if (a.ok) a.release();
  }
});

test("the beta's hub and its multiplexed seat pool hold the room's reconnect wave", () => {
  const env = betaWsEnv();
  assert.ok(int(env.WS_MAX_CONNECTIONS) >= WAVE, `WS_MAX_CONNECTIONS ${env.WS_MAX_CONNECTIONS} is under the wave's ${WAVE}`);
  assert.ok(int(env.WS_MUX_MAX_SEATS) >= WAVE, `WS_MUX_MAX_SEATS ${env.WS_MUX_MAX_SEATS} is under the wave's ${WAVE}`);
  assert.ok(
    int(env.WS_MAX_NEW_CONNECTIONS_PER_MINUTE) >= 2 * WAVE,
    `WS_MAX_NEW_CONNECTIONS_PER_MINUTE ${env.WS_MAX_NEW_CONNECTIONS_PER_MINUTE} is under two waves a minute`,
  );
});

test("a journeys stack keeps the TEST profile's per-address cap, which J-developer-09 #6 storms", () => {
  const before = process.env.LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS;
  delete process.env.LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS;
  try {
    const env = wsService({ c: () => ({}), secrets: {}, urlOf: () => '', PORTS: {} }).env();
    assert.equal(env.WS_PER_IP_MAX_CONNECTIONS, '64');
  } finally {
    if (before !== undefined) process.env.LOCAL_STACK_WS_PER_IP_MAX_CONNECTIONS = before;
  }
});
