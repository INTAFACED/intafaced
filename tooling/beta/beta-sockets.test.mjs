/**
 * The beta's stream limits fit a room of testers (#12400): the socket limits svc-ws runs with on the beta, read from the
 * beta's own start (beta-host.mjs stackEnv into local-stack-services/ws.mjs), hold 50 testers on one network with
 * several tabs each, and a reconnect wave (every tab opening again before its old sockets are closed) is admitted whole,
 * with no refusal and no ban, by svc-ws's own guard (services/svc-ws/src/per-ip.ts).
 *
 * The room, measured on 2 Dec on the beta: an open futures desk tab opens no socket (the venue's desk reads its book and
 * candles over HTTP), and the most sockets any tab can open is 2 (a chart on one of our own markets: its trades stream,
 * apps/customer/src/features/trade/Chart.tsx, and its candle stream, apps/customer/src/features/charts/screen/live-candles.ts).
 */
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
/** In a reconnect wave each tab's new sockets open before svc-ws has closed its old ones (its heartbeat ends them). */
const WAVE = 2 * ROOM;

/** The WS_* values svc-ws starts with on the beta: the beta's stack environment, through the stack's own ws wiring. */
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
  // The storm ban stays on for the beta: the room fits under the cap, so it never fires.
  assert.equal(guard.banEnabled, true, 'the beta keeps the storm ban on');
  const room = '203.0.113.7';
  const open = [];
  for (let i = 0; i < ROOM; i += 1) {
    const a = guard.admit(room);
    assert.equal(a.ok, true, `socket ${i + 1} of the room's ${ROOM} was refused ${a.code}`);
    open.push(a);
  }
  // The beta moves, or the network drops: every tab opens its sockets again while the old ones are still counted.
  now += 1_000;
  const again = [];
  for (let i = 0; i < ROOM; i += 1) {
    const a = guard.admit(room);
    assert.equal(a.ok, true, `reconnect ${i + 1} of ${ROOM} was refused ${a.code}`);
    again.push(a);
  }
  for (const a of open) a.release();
  // A second wave right after (a tab that reconnects twice) is admitted too: nothing was banned.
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
