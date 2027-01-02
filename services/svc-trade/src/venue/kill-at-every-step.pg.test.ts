import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import postgres from 'postgres';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { tradeAdminUrl } from '../trade-admin.testkit.js';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client/money';
import {
  decodeVenueWire,
  encodeVenueWire,
  venueClientOrderId,
  type PreparedVenueAction,
  type UserVenueOrderRecord,
  type VenueSignature,
  type VenueSubmitOutcome,
} from '@intafaced/venue-contracts';
import { userVenueHandler } from '@intafaced/venue-hyperliquid';
import { PRACTICE_VENUE_ID, PracticeStore, PracticeVenue, type ListedCoin } from '@intafaced/venue-practice';
import { HttpUserVenue } from './http-user-venue.js';
import { SqlPreparedActionStore } from './prepared-action-store.js';
import { UserVenueDoor } from './user-venue-door.js';
import { attachUserVenueRoutes } from './user-venue-rest.js';
import { StoreVenueRoutingGate } from './venue-listing.js';
import { listedTestStore } from './venue-listing-store.js';
import { UserVenueRouter } from './venue-router.js';
import { OrderSender, SENDER_LINE, SENDER_TIMES } from './who-sends.js';

const THIS_FILE = fileURLToPath(import.meta.url);
const HERE = dirname(THIS_FILE);
const PKG = join(HERE, '..', '..');
const DRIZZLE_DIR = join(PKG, 'drizzle');
const CHAIN_ID = 421_614;
const USER_ID = '11111111-1111-4111-8111-111111112401';
const BUILDER = { address: '0x00000000000000000000000000000000000000b9', feeBps: parseAmount('1') } as const;

const PRACTICE_COINS: readonly ListedCoin[] = [
  {
    coin: 'BTC',
    dex: null,
    szDecimals: 5,
    maxLeverage: 40,
    onlyIsolated: false,
    marginTiers: [{ from: '0', maxLeverage: 40 }],
  },
  {
    coin: 'ETH',
    dex: null,
    szDecimals: 4,
    maxLeverage: 25,
    onlyIsolated: false,
    marginTiers: [{ from: '0', maxLeverage: 25 }],
  },
  {
    coin: 'HYPE',
    dex: null,
    szDecimals: 2,
    maxLeverage: 10,
    onlyIsolated: false,
    marginTiers: [{ from: '0', maxLeverage: 10 }],
  },
];

const INITIAL_BOOKS = [
  { coin: 'BTC', bid: '60000', ask: '60010', mark: '60005', size: '100' },
  { coin: 'ETH', bid: '3000', ask: '3002', mark: '3001', size: '500' },
  { coin: 'HYPE', bid: '20', ask: '20.02', mark: '20.01', size: '10000' },
] as const;

type PracticeTypedData = {
  readonly domain: { readonly name: string; readonly version: string; readonly chainId: number };
  readonly types: Record<string, readonly { readonly name: string; readonly type: string }[]>;
  readonly primaryType: string;
  readonly message: Record<string, unknown>;
};

/** One clock for the test and every process it starts: the machine's, moved on by the milliseconds in the file. A restarted process reads the same time. */
const clockOf = (file: string | undefined) => {
  if (!file) throw new Error('KILL_TEST_CLOCK_FILE is required');
  return () => new Date(Date.now() + Number(readFileSync(file, 'utf8')));
};

async function runVenuePracticeChild(): Promise<void> {
  const sqliteFile = process.env.KILL_TEST_SQLITE_FILE;
  if (!sqliteFile) throw new Error('KILL_TEST_SQLITE_FILE is required');
  const chainId = Number(process.env.KILL_TEST_CHAIN_ID ?? CHAIN_ID);
  const clock = clockOf(process.env.KILL_TEST_CLOCK_FILE);
  const store = new PracticeStore(sqliteFile);
  const venue = new PracticeVenue({
    id: PRACTICE_VENUE_ID,
    displayName: 'Practice',
    appEnv: 'test',
    chainId,
    deposit: null,
    clock,
    store,
    markets: PRACTICE_COINS,
    start: parseAmount('100000'),
    addresses: null,
    history: {
      candles: async () => [],
      candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
      fundingHistory: async () => [],
      wideBook: async () => {
        throw new Error('wideBook unused in test');
      },
    },
  });
  const now = clock().getTime();
  for (const b of INITIAL_BOOKS) {
    venue.onBook({ coin: b.coin, timeMs: now, bids: [{ px: b.bid, sz: b.size }], asks: [{ px: b.ask, sz: b.size }] });
    venue.onPrices({
      coin: b.coin,
      mark: b.mark,
      oracle: b.mark,
      dayOpen: null,
      funding: null,
      openInterest: null,
      dayBaseVolume: null,
      dayVolume: null,
    });
  }
  const server = http.createServer(
    userVenueHandler(venue, {
      chainId,
      deposit: null,
      source: { kind: 'practice', recording: null, trader: null, misses: () => [] },
    }),
  );
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  process.on('SIGTERM', () => {
    server.closeAllConnections();
    server.close(() => {
      store.close();
      process.exit(0);
    });
  });
  process.stdout.write(`${JSON.stringify({ ready: true, port, pid: process.pid, venueId: venue.venue.id })}\n`);
}

async function runSvcTradeChild(): Promise<void> {
  const pgUrl = process.env.KILL_TEST_PG_URL;
  const venueUrl = process.env.KILL_TEST_VENUE_URL;
  const userId = process.env.KILL_TEST_USER_ID ?? USER_ID;
  if (!pgUrl || !venueUrl) throw new Error('KILL_TEST_PG_URL and KILL_TEST_VENUE_URL are required');
  const now = clockOf(process.env.KILL_TEST_CLOCK_FILE);
  const sql = postgres(pgUrl, { infer: true, max: 4, onnotice: () => undefined });
  const sender = new OrderSender(sql, postgres(pgUrl, { infer: true, onnotice: () => undefined, ...SENDER_LINE }));
  await sender.start();
  const store = new SqlPreparedActionStore(sql, sender, { ...SENDER_TIMES, landsMs: LANDS_MS });
  const plant = process.env.KILL_TEST_PLANT;
  if (plant === 'let go too early') {
    store.claimSendRow = async (user, key, { until }) => {
      await sql`UPDATE trade.user_venue_actions SET sending_until = ${until} WHERE user_id = ${user} AND business_key = ${key}`;
      return store.find(user, key);
    };
  }
  if (plant) {
    const asked = store.maySend.bind(store);
    store.maySend = async (...one) => asked(...one).then(() => 'yes');
  }
  const door = new UserVenueDoor({
    connect: () => HttpUserVenue.connect({ baseUrl: venueUrl, timeoutMs: 5000, submitTimeoutMs: 20_000 }),
    appEnv: 'test',
    store,
    stepUp: { require: async () => ({ stepUpEventId: 'unused', consumedAt: null, replayed: false }) },
    builder: BUILDER,
    now,
    listings: new StoreVenueRoutingGate(listedTestStore(['BTC-PERP', 'ETH-PERP', 'HYPE-PERP'], PRACTICE_VENUE_ID)),
    slippageCapBps: 50,
    spreadLimitBps: 100,
    closeSlippageBps: 1000,
  });
  const router = new UserVenueRouter({ doors: [door], store, now });
  const principal: Principal = {
    sub: userId,
    userId,
    sid: '33333333-3333-4333-8333-333333332401',
    fam: '44444444-4444-4444-8444-444444442401',
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 3_600_000),
  };
  const app = Fastify({ logger: false });
  attachUserVenueRoutes(app, router, {
    requirePrincipal: () => principal,
    requireTradeJurisdiction: () => true,
    slippageCapBps: 50,
    spreadLimitBps: 100,
  });
  app.post('/_test/settle', async (req, reply) => {
    const body = req.body as { actionKey?: string } | null;
    const settled = await door.settleUnanswered(principal, body?.actionKey ?? '');
    return reply.code(200).send(settled);
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  const addr = app.server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  process.on('SIGTERM', () => {
    void app
      .close()
      .then(() => sql.end({ timeout: 2 }))
      .finally(() => process.exit(0));
  });
  process.stdout.write(`${JSON.stringify({ ready: true, port, pid: process.pid })}\n`);
}

/** Shorter than in real life, so that the test needn't wait for it. */
const LANDS_MS = 6_000;

interface PgTrap {
  /** `hold`: the statement waits on its way to Postgres until `held` is over. */
  readonly mode: 'before_send' | 'after_commit' | 'hold';
  readonly held?: Promise<void>;
  readonly sql: RegExp;
  readonly paramText?: string;
  readonly tagPrefix?: string;
  readonly onTrigger: () => void;
}

interface PgProxy {
  readonly port: number;
  arm(trap: PgTrap): void;
  disarm(): void;
  close(): Promise<void>;
}

const PG_SSL_REQUEST_CODE = 80877103;

async function startPgProxy(targetHost: string, targetPort: number): Promise<PgProxy> {
  let armed: PgTrap | null = null;
  const sockets = new Set<net.Socket>();
  const server = net.createServer((client) => {
    sockets.add(client);
    const upstream = net.createConnection({ host: targetHost, port: targetPort });
    sockets.add(upstream);
    // Each frame is a small write of its own: without this, TCP holds the second one back for about 40 ms on every statement.
    client.setNoDelay(true);
    upstream.setNoDelay(true);
    let startupDone = false;
    let c2sBuf = Buffer.alloc(0);
    let s2cBuf = Buffer.alloc(0);
    const statements = new Map<string, string>();
    let commitTrap: PgTrap | null = null;
    let sawComplete = false;
    let heldFrames: Buffer[] = [];
    let closed = false;
    let waits: Promise<void> | null = null;
    /** What comes after a statement that waits, waits behind it. */
    const send = (frame: Buffer) => void (waits ? waits.then(() => upstream.write(frame)) : upstream.write(frame));

    const shutdown = () => {
      if (closed) return;
      closed = true;
      sockets.delete(client);
      sockets.delete(upstream);
      client.destroy();
      upstream.destroy();
    };
    client.on('error', shutdown);
    upstream.on('error', shutdown);
    client.on('close', shutdown);
    upstream.on('close', shutdown);

    client.on('data', (chunk: Buffer) => {
      if (closed) return;
      c2sBuf = Buffer.concat([c2sBuf, chunk]);
      while (!startupDone) {
        if (c2sBuf.length < 8) return;
        const len = c2sBuf.readInt32BE(0);
        if (c2sBuf.length < len) return;
        const code = c2sBuf.readInt32BE(4);
        const frame = Buffer.from(c2sBuf.subarray(0, len));
        c2sBuf = c2sBuf.subarray(len);
        upstream.write(frame);
        if (code !== PG_SSL_REQUEST_CODE) startupDone = true;
      }
      while (c2sBuf.length >= 5) {
        const type = c2sBuf[0]!;
        const len = c2sBuf.readUInt32BE(1);
        const total = 1 + len;
        if (c2sBuf.length < total) return;
        const frame = Buffer.from(c2sBuf.subarray(0, total));
        c2sBuf = c2sBuf.subarray(total);
        if (type === 0x50) {
          // Parse ('P'): stmtName\0query\0...
          const z1 = frame.indexOf(0, 5);
          const z2 = z1 >= 0 ? frame.indexOf(0, z1 + 1) : -1;
          if (z1 >= 0 && z2 >= 0) {
            statements.set(frame.subarray(5, z1).toString('utf8'), frame.subarray(z1 + 1, z2).toString('utf8'));
          }
          send(frame);
          continue;
        }
        let sqlText: string | null = null;
        if (type === 0x42) {
          // Bind ('B'): portal\0stmtName\0...
          const z1 = frame.indexOf(0, 5);
          const z2 = z1 >= 0 ? frame.indexOf(0, z1 + 1) : -1;
          if (z1 >= 0 && z2 >= 0) {
            sqlText = statements.get(frame.subarray(z1 + 1, z2).toString('utf8')) ?? '';
          }
        } else if (type === 0x51) {
          // Simple Query ('Q'): query\0
          const z = frame.indexOf(0, 5);
          sqlText = frame.subarray(5, z === -1 ? frame.length : z).toString('utf8');
        }
        if (
          sqlText !== null &&
          armed !== null &&
          armed.sql.test(sqlText) &&
          (!armed.paramText || frame.includes(Buffer.from(armed.paramText, 'utf8')))
        ) {
          const hit = armed;
          armed = null;
          if (hit.mode === 'hold') {
            hit.onTrigger();
            waits = hit.held ?? null;
            send(frame);
            continue;
          }
          if (hit.mode === 'before_send') {
            hit.onTrigger();
            shutdown();
            return;
          }
          commitTrap = hit;
          sawComplete = false;
          heldFrames = [];
        }
        send(frame);
      }
    });

    upstream.on('data', (chunk: Buffer) => {
      if (closed) return;
      if (!startupDone) {
        client.write(chunk);
        return;
      }
      s2cBuf = Buffer.concat([s2cBuf, chunk]);
      while (s2cBuf.length >= 5) {
        const type = s2cBuf[0]!;
        const len = s2cBuf.readUInt32BE(1);
        const total = 1 + len;
        if (s2cBuf.length < total) return;
        const frame = Buffer.from(s2cBuf.subarray(0, total));
        s2cBuf = s2cBuf.subarray(total);
        if (commitTrap !== null) {
          heldFrames.push(frame);
          if (type === 0x43) {
            // CommandComplete ('C')
            const tag = frame.subarray(5, total - 1).toString('utf8');
            if (!commitTrap.tagPrefix || tag.startsWith(commitTrap.tagPrefix)) sawComplete = true;
          } else if (type === 0x45) {
            // ErrorResponse ('E'): statement failed, release held frames normally.
            for (const f of heldFrames) client.write(f);
            heldFrames = [];
            commitTrap = null;
            sawComplete = false;
          } else if (type === 0x5a && sawComplete && frame[5] === 0x49) {
            // ReadyForQuery ('Z') with Idle ('I'): statement is committed on Postgres.
            const hit = commitTrap;
            commitTrap = null;
            heldFrames = [];
            sawComplete = false;
            hit.onTrigger();
            client.destroy();
            upstream.end();
            closed = true;
            sockets.delete(client);
            sockets.delete(upstream);
            return;
          }
          continue;
        }
        client.write(frame);
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    port,
    arm: (trap) => {
      armed = trap;
    },
    disarm: () => {
      armed = null;
    },
    close: () =>
      new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        sockets.clear();
        server.close(() => resolve());
      }),
  };
}

interface RecordedSubmit {
  readonly nonce: string;
  readonly kind: string;
  readonly cloids: readonly string[];
  readonly digest: string;
  readonly forwarded: boolean;
  readonly at: number;
}

type VenueProxyTrap =
  | { readonly mode: 'kill-svc-before-forward'; readonly onTrigger: () => void }
  | { readonly mode: 'kill-svc-after-venue-200'; readonly onTrigger: () => void }
  | { readonly mode: 'hold'; readonly onTrigger: () => void; readonly held: Promise<void> }
  | { readonly mode: 'kill-venue-after-venue-200'; readonly onTrigger: () => Promise<void> };

interface VenueProxy {
  readonly port: number;
  readonly allRequests: { readonly method: string; readonly path: string }[];
  readonly submitAttempts: RecordedSubmit[];
  readonly forwardedSubmits: RecordedSubmit[];
  setTargetPort(port: number): void;
  arm(trap: VenueProxyTrap): void;
  disarm(): void;
  close(): Promise<void>;
}

function parseSubmitRecord(rawBody: string, forwarded: boolean): RecordedSubmit | null {
  try {
    const parsed = decodeVenueWire<{ prepared?: PreparedVenueAction }>(JSON.parse(rawBody));
    const p = parsed.prepared;
    if (!p) return null;
    const cloids =
      p.intent.kind === 'place_order'
        ? [venueClientOrderId(p.venueId, p.intent.clientOrderKey)]
        : p.intent.kind === 'replace_order'
          ? [venueClientOrderId(p.venueId, p.intent.order.clientOrderKey)]
          : p.intent.kind === 'place_orders'
            ? p.intent.orders.map((o) => venueClientOrderId(p.venueId, o.clientOrderKey))
            : [];
    return { nonce: p.nonce, kind: p.intent.kind, cloids, digest: p.digest, forwarded, at: Date.now() };
  } catch {
    return null;
  }
}

async function startVenueProxy(initialTargetPort: number): Promise<VenueProxy> {
  let targetPort = initialTargetPort;
  let armed: VenueProxyTrap | null = null;
  const allRequests: { method: string; path: string }[] = [];
  const submitAttempts: RecordedSubmit[] = [];
  const forwardedSubmits: RecordedSubmit[] = [];

  const server = http.createServer((req, res) => {
    const method = req.method ?? 'GET';
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const bodyBuf = Buffer.concat(chunks);
      const rawBody = bodyBuf.toString('utf8');
      allRequests.push({ method, path });
      const isSubmit = method === 'POST' && path === '/submit';

      if (isSubmit && armed?.mode === 'kill-svc-before-forward') {
        const hit = armed;
        armed = null;
        const rec = parseSubmitRecord(rawBody, false);
        if (rec) submitAttempts.push(rec);
        hit.onTrigger();
        req.socket.destroy();
        return;
      }

      if (isSubmit) {
        const rec = parseSubmitRecord(rawBody, true);
        if (rec) {
          submitAttempts.push(rec);
          forwardedSubmits.push(rec);
        }
      }

      const trapForResponse = isSubmit && armed && armed.mode !== 'kill-svc-before-forward' ? armed : null;
      if (trapForResponse) armed = null;

      const upstream = http.request(
        {
          host: '127.0.0.1',
          port: targetPort,
          method,
          path: req.url ?? '/',
          headers: { ...req.headers, connection: 'close', host: `127.0.0.1:${targetPort}` },
          agent: false,
        },
        (upRes) => {
          const replyChunks: Buffer[] = [];
          upRes.on('data', (c: Buffer) => replyChunks.push(c));
          upRes.on('end', () => {
            const replyBuf = Buffer.concat(replyChunks);
            if (trapForResponse && trapForResponse.mode !== 'hold' && upRes.statusCode === 200) {
              if (trapForResponse.mode === 'kill-svc-after-venue-200') {
                trapForResponse.onTrigger();
                req.socket.destroy();
                return;
              }
              void trapForResponse.onTrigger().finally(() => {
                req.socket.destroy();
              });
              return;
            }
            if (!res.writableEnded && !res.destroyed) {
              res.writeHead(upRes.statusCode ?? 502, upRes.headers);
              res.end(replyBuf);
            }
          });
        },
      );
      upstream.on('error', () => {
        if (!res.writableEnded && !res.destroyed) {
          req.socket.destroy();
        }
      });
      if (trapForResponse?.mode === 'hold') {
        trapForResponse.onTrigger();
        void trapForResponse.held.then(() => upstream.end(bodyBuf));
      } else upstream.end(bodyBuf);
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    port,
    allRequests,
    submitAttempts,
    forwardedSubmits,
    setTargetPort: (nextPort) => {
      targetPort = nextPort;
    },
    arm: (trap) => {
      armed = trap;
    },
    disarm: () => {
      armed = null;
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

interface RunningChild {
  readonly proc: ChildProcess;
  readonly pid: number;
  readonly port: number;
  readonly venueId?: string;
  readonly exited: Promise<{ readonly code: number | null; readonly signal: NodeJS.Signals | null }>;
  stderr(): string;
}

const liveChildren = new Set<ChildProcess>();

/**
 * This file and what it imports, as one file of plain JavaScript. Eleven processes start in this test, and each one took a second to
 * translate and load hundreds of files. The esbuild is the one `tsx` translates with. venue-sim reads its own folder, so it stays outside,
 * and with it the packages it shares with the service, so that a process holds one copy of their classes.
 */
async function buildChild(outfile: string): Promise<void> {
  const tsx = createRequire(import.meta.url).resolve('tsx/package.json');
  const esbuild = createRequire(tsx)('esbuild') as { build(options: Record<string, unknown>): Promise<unknown> };
  await esbuild.build({
    entryPoints: [THIS_FILE],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: `node${process.versions.node}`,
    external: ['vitest', '@intafaced/venue-sim', '@intafaced/venue-contracts', '@intafaced/ledger-client'],
    banner: { js: "import { createRequire as requireFrom } from 'node:module'; const require = requireFrom(import.meta.url);" },
    logLevel: 'error',
  });
}

async function spawnRole(childFile: string, role: 'venue-practice' | 'svc-trade', extraEnv: Record<string, string>): Promise<RunningChild> {
  const proc = spawn(process.execPath, [childFile], {
    cwd: PKG,
    env: {
      PATH: process.env.PATH ?? '',
      ...(process.env.HOME ? { HOME: process.env.HOME } : {}),
      ...(process.env.NODE_OPTIONS ? { NODE_OPTIONS: process.env.NODE_OPTIONS } : {}),
      KILL_TEST_ROLE: role,
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  liveChildren.add(proc);
  let stderrText = '';
  proc.stderr.setEncoding('utf8');
  proc.stderr.on('data', (chunk: string) => {
    stderrText += chunk;
  });

  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    proc.once('exit', (code, signal) => {
      liveChildren.delete(proc);
      resolve({ code, signal });
    });
  });

  const bootTimeout = AbortSignal.timeout(20_000);
  const ready = await new Promise<{ port: number; pid: number; venueId?: string }>((resolve, reject) => {
    let stdoutBuf = '';
    const onTimeout = () => {
      proc.kill('SIGKILL');
      reject(new Error(`${role} timed out starting; stderr:\n${stderrText}`));
    };
    bootTimeout.addEventListener('abort', onTimeout, { once: true });
    proc.once('error', (err) => {
      bootTimeout.removeEventListener('abort', onTimeout);
      reject(err);
    });
    proc.once('exit', (code, signal) => {
      bootTimeout.removeEventListener('abort', onTimeout);
      reject(new Error(`${role} exited before ready (code=${code}, signal=${signal}); stderr:\n${stderrText}`));
    });
    proc.stdout.setEncoding('utf8');
    proc.stdout.on('data', (chunk: string) => {
      stdoutBuf += chunk;
      const lines = stdoutBuf.split('\n');
      stdoutBuf = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
          const msg = JSON.parse(trimmed) as { ready?: boolean; port?: number; pid?: number; venueId?: string };
          if (msg.ready === true && typeof msg.port === 'number' && typeof msg.pid === 'number') {
            bootTimeout.removeEventListener('abort', onTimeout);
            resolve({ port: msg.port, pid: msg.pid, venueId: msg.venueId });
            return;
          }
        } catch {}
      }
    });
  });

  return { proc, pid: ready.pid, port: ready.port, venueId: ready.venueId, exited, stderr: () => stderrText };
}

async function sigkill(child: RunningChild): Promise<void> {
  try {
    process.kill(child.pid, 'SIGKILL');
  } catch {}
  const ended = await child.exited;
  expect(ended.signal).toBe('SIGKILL');
}

async function stopClean(child: RunningChild | null): Promise<void> {
  if (!child || child.proc.exitCode !== null || child.proc.signalCode !== null) return;
  try {
    process.kill(child.pid, 'SIGTERM');
  } catch {}
  await child.exited;
}

if (process.env.KILL_TEST_ROLE === 'venue-practice') {
  await runVenuePracticeChild();
} else if (process.env.KILL_TEST_ROLE === 'svc-trade') {
  await runSvcTradeChild();
} else {
  describe('real-process SIGKILL crash recovery at every step against venue-practice on Postgres', { timeout: 120_000 }, () => {
    const wallet = privateKeyToAccount(keccak256(toHex('intafaced TEST wallet svc-trade kill-at-every-step')));
    const owner = wallet.address.toLowerCase();
    const signer = { role: 'owner' as const, address: owner };

    let db: TestDatabase;
    let tempDir: string;
    let childDir: string;
    let childFile: string;
    let sqliteFile: string;
    let clockFile: string;
    let pgProxy: PgProxy;
    let venueProxy: VenueProxy;
    let venueChild: RunningChild | null = null;
    let svcChild: RunningChild | null = null;
    let venueId: string;

    const signPrepared = async (prepared: PreparedVenueAction): Promise<VenueSignature> => {
      const typed = prepared.typedData as PracticeTypedData;
      const signature = await wallet.signTypedData({
        domain: typed.domain,
        types: typed.types,
        primaryType: typed.primaryType,
        message: typed.message,
      });
      return { digest: prepared.digest, signature, signedBy: owner };
    };

    const proxyPgUrl = (): string => {
      const parsed = new URL(db.url);
      parsed.hostname = '127.0.0.1';
      parsed.port = String(pgProxy.port);
      return parsed.toString();
    };

    const startVenue = async (): Promise<RunningChild> => {
      const child = await spawnRole(childFile, 'venue-practice', {
        KILL_TEST_SQLITE_FILE: sqliteFile,
        KILL_TEST_CHAIN_ID: String(CHAIN_ID),
        KILL_TEST_CLOCK_FILE: clockFile,
      });
      venueChild = child;
      return child;
    };

    const startSvc = async (plant = ''): Promise<RunningChild> => {
      const child = await spawnRole(childFile, 'svc-trade', {
        KILL_TEST_PG_URL: proxyPgUrl(),
        KILL_TEST_VENUE_URL: `http://127.0.0.1:${venueProxy.port}`,
        KILL_TEST_USER_ID: USER_ID,
        KILL_TEST_CLOCK_FILE: clockFile,
        KILL_TEST_PLANT: plant,
      });
      svcChild = child;
      return child;
    };

    const postJson = async (path: string, payload: unknown): Promise<{ status: number; json: Record<string, unknown> }> => {
      const res = await fetch(`http://127.0.0.1:${svcChild!.port}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as Record<string, unknown>;
      return { status: res.status, json };
    };

    const getJson = async (path: string): Promise<{ status: number; json: Record<string, unknown> }> => {
      const res = await fetch(`http://127.0.0.1:${svcChild!.port}${path}`);
      const json = (await res.json()) as Record<string, unknown>;
      return { status: res.status, json };
    };

    const prepareOrder = (symbol: string, tag: string, price: string, amount: string) => {
      const clientOrderKey = `order:${owner}:kill:${tag}`;
      return {
        clientOrderKey,
        cloid: venueClientOrderId(venueId, clientOrderKey),
        payload: {
          owner,
          signer,
          intent: {
            kind: 'place_order',
            symbol,
            side: 'buy',
            type: 'limit',
            amount,
            price,
            timeInForce: 'GTC',
            reduceOnly: false,
            clientOrderKey,
            builderFee: null,
          },
        },
      };
    };

    const expectDroppedByKill = async (req: Promise<unknown>, victim: RunningChild): Promise<void> => {
      const [reqResult, ended] = await Promise.all([req.then(() => 'responded' as const).catch(() => 'dropped' as const), victim.exited]);
      expect(ended.signal).toBe('SIGKILL');
      expect(reqResult).toBe('dropped');
    };

    beforeAll(async () => {
      const migrations = readdirSync(DRIZZLE_DIR)
        .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
        .sort()
        .map((f) => readFileSync(join(DRIZZLE_DIR, f), 'utf8'));
      db = await createTestDatabase({ url: await tradeAdminUrl(), service: 'trade', migrations });
      const parsedDb = new URL(db.url);
      pgProxy = await startPgProxy(parsedDb.hostname, Number(parsedDb.port || 5432));

      tempDir = mkdtempSync(join(tmpdir(), 'kill-at-every-step-'));
      sqliteFile = join(tempDir, 'practice-accounts.sqlite');
      clockFile = join(tempDir, 'clock-ahead-ms');
      writeFileSync(clockFile, '0');
      // Inside the package, so that it finds what it still imports.
      childDir = mkdtempSync(join(PKG, 'node_modules', '.kill-at-every-step-'));
      childFile = join(childDir, 'child.mjs');
      await buildChild(childFile);
      const v = await startVenue();
      venueId = v.venueId ?? PRACTICE_VENUE_ID;
      const directVenue = await HttpUserVenue.connect({ baseUrl: `http://127.0.0.1:${v.port}`, timeoutMs: 5000 });
      const approvalPrepared = await directVenue.prepare({ venueId, owner, subAccount: null }, signer, {
        kind: 'approve_builder_fee',
        builder: BUILDER.address,
        maxFeeBps: BUILDER.feeBps,
      });
      const approvalOutcome = await directVenue.submit(approvalPrepared, await signPrepared(approvalPrepared));
      expect(approvalOutcome).toMatchObject({ definite: true, accepted: true });
      venueProxy = await startVenueProxy(v.port);
      await startSvc();
    }, 60_000);

    afterAll(async () => {
      await stopClean(svcChild).catch(() => undefined);
      await stopClean(venueChild).catch(() => undefined);
      for (const proc of liveChildren) {
        try {
          proc.kill('SIGKILL');
        } catch {}
      }
      liveChildren.clear();
      await venueProxy?.close().catch(() => undefined);
      await pgProxy?.close().catch(() => undefined);
      for (const dir of [tempDir, childDir]) if (dir) rmSync(dir, { recursive: true, force: true });
      await db?.drop().catch(() => undefined);
    }, 30_000);

    it('recovers deterministically with exact order count and zero duplicate nonces across all 6 kill points (including replace_order)', async () => {
      const expectedCloids: string[] = [];

      // --- Setup for Step 4b: place resting order on HYPE-PERP to be replaced ---
      const origReplace = prepareOrder('HYPE-PERP', 'step4b-orig', '18', '2');
      expectedCloids.push(origReplace.cloid);
      const origPrep = await postJson('/api/v1/venue/prepare', origReplace.payload);
      expect(origPrep.status, JSON.stringify(origPrep.json)).toBe(200);
      const origPrepared = decodeVenueWire<PreparedVenueAction>(origPrep.json.prepared);
      const origSub = await postJson('/api/v1/venue/submit', {
        actionKey: origPrep.json.actionKey,
        signature: await signPrepared(origPrepared),
      });
      expect(origSub.status, JSON.stringify(origSub.json)).toBe(200);
      expect(origSub.json.outcome).toMatchObject({ definite: true, accepted: true, order: { status: 'open' } });

      // --- Phase 1: Trigger both 30s-lease SIGKILLs first (Step 3 on ETH-PERP & Step 4b replace_order on HYPE-PERP) ---
      // Step 3: SIGKILL svc-trade after signOnce commits (sending_until locked), BEFORE POST /submit reaches venue-practice.
      const step3 = prepareOrder('ETH-PERP', 'step3', '2800', '0.05');
      expectedCloids.push(step3.cloid);
      const step3Prep = await postJson('/api/v1/venue/prepare', step3.payload);
      expect(step3Prep.status, JSON.stringify(step3Prep.json)).toBe(200);
      const step3Key = String(step3Prep.json.actionKey);
      const step3Prepared = decodeVenueWire<PreparedVenueAction>(step3Prep.json.prepared);
      const step3Sig = await signPrepared(step3Prepared);

      const svcForStep3 = svcChild!;
      venueProxy.arm({
        mode: 'kill-svc-before-forward',
        onTrigger: () => {
          process.kill(svcForStep3.pid, 'SIGKILL');
        },
      });
      await expectDroppedByKill(postJson('/api/v1/venue/submit', { actionKey: step3Key, signature: step3Sig }), svcForStep3);

      // Verify DB state: signature persisted, sending_until locked, last_outcome null, and order NOT on venue.
      const [step3Row] = await db.sql<{ has_sig: boolean; locked: boolean; has_outcome: boolean }[]>`
        SELECT signature IS NOT NULL AS has_sig, sending_until > now() AS locked, last_outcome IS NOT NULL AS has_outcome
        FROM trade.user_venue_actions WHERE user_id = ${USER_ID} AND business_key = ${step3Key}`;
      expect(step3Row).toEqual({ has_sig: true, locked: true, has_outcome: false });
      const step3Lookup = await fetch(`http://127.0.0.1:${venueChild!.port}/order-by-client-id`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(encodeVenueWire({ account: { venueId, owner, subAccount: null }, venueClientOrderId: step3.cloid })),
      });
      expect(((await step3Lookup.json()) as { value: unknown }).value).toBeNull();

      await startSvc();
      const step3WhileLocked = await postJson('/api/v1/venue/submit', { actionKey: step3Key, signature: step3Sig });
      expect(step3WhileLocked.status).toBe(409);
      expect(step3WhileLocked.json.intafacedCode).toBe('idempotency.in_progress');

      // Step 4b (replace_order): venue-practice commits replacement to SQLite WAL & replies 200; Proxy A holds reply and SIGKILLs svc-trade before recordOutcome.
      const step4bNewKey = `order:${owner}:kill:step4b-new`;
      const step4bNewCloid = venueClientOrderId(venueId, step4bNewKey);
      expectedCloids.push(step4bNewCloid);
      const step4bActionKey = `replace:${owner}:kill:step4b`;
      const step4bPrep = await postJson('/api/v1/venue/prepare', {
        owner,
        signer,
        actionKey: step4bActionKey,
        intent: {
          kind: 'replace_order',
          symbol: 'HYPE-PERP',
          venueClientOrderId: origReplace.cloid,
          order: {
            kind: 'place_order',
            symbol: 'HYPE-PERP',
            side: 'buy',
            type: 'limit',
            amount: '2',
            price: '18.5',
            timeInForce: 'GTC',
            reduceOnly: false,
            clientOrderKey: step4bNewKey,
            builderFee: null,
          },
        },
      });
      expect(step4bPrep.status, JSON.stringify(step4bPrep.json)).toBe(200);
      const step4bPrepared = decodeVenueWire<PreparedVenueAction>(step4bPrep.json.prepared);
      const step4bSig = await signPrepared(step4bPrepared);

      const svcForStep4b = svcChild!;
      venueProxy.arm({
        mode: 'kill-svc-after-venue-200',
        onTrigger: () => {
          process.kill(svcForStep4b.pid, 'SIGKILL');
        },
      });
      await expectDroppedByKill(postJson('/api/v1/venue/submit', { actionKey: step4bActionKey, signature: step4bSig }), svcForStep4b);

      const [step4bRow] = await db.sql<{ has_sig: boolean; locked: boolean; has_outcome: boolean }[]>`
        SELECT signature IS NOT NULL AS has_sig, sending_until > now() AS locked, last_outcome IS NOT NULL AS has_outcome
        FROM trade.user_venue_actions WHERE user_id = ${USER_ID} AND business_key = ${step4bActionKey}`;
      expect(step4bRow).toEqual({ has_sig: true, locked: true, has_outcome: false });

      await startSvc();
      const step4bWhileLocked = await postJson('/api/v1/venue/submit', { actionKey: step4bActionKey, signature: step4bSig });
      expect(step4bWhileLocked.status).toBe(409);
      expect(step4bWhileLocked.json.intafacedCode).toBe('idempotency.in_progress');

      // --- Phase 2: Steps 1a, 1b, 2, 4a, 5, 6 on BTC-PERP (run while Step 3 & Step 4b leases tick down in parallel) ---

      // Step 1a: SIGKILL svc-trade during prepare before insertOnce (after holdMarkets commits).
      const step1a = prepareOrder('BTC-PERP', 'step1a', '55000', '0.01');
      expectedCloids.push(step1a.cloid);
      const svcForStep1a = svcChild!;
      pgProxy.arm({
        mode: 'before_send',
        sql: /INSERT INTO trade\.user_venue_actions/i,
        paramText: step1a.clientOrderKey,
        onTrigger: () => {
          process.kill(svcForStep1a.pid, 'SIGKILL');
        },
      });
      await expectDroppedByKill(postJson('/api/v1/venue/prepare', step1a.payload), svcForStep1a);

      const step1aActions = await db.sql`
        SELECT 1 FROM trade.user_venue_actions WHERE user_id = ${USER_ID} AND business_key = ${step1a.clientOrderKey}`;
      const step1aClaims = await db.sql`
        SELECT 1 FROM trade.user_venue_market_claims WHERE user_id = ${USER_ID} AND business_key = ${step1a.clientOrderKey}`;
      expect(step1aActions).toHaveLength(0);
      expect(step1aClaims).toHaveLength(1);

      await startSvc();
      const step1aRetryPrep = await postJson('/api/v1/venue/prepare', step1a.payload);
      expect(step1aRetryPrep.status, JSON.stringify(step1aRetryPrep.json)).toBe(200);
      expect(step1aRetryPrep.json.reused).toBe(false);
      const step1aPrepared = decodeVenueWire<PreparedVenueAction>(step1aRetryPrep.json.prepared);
      const step1aSub = await postJson('/api/v1/venue/submit', {
        actionKey: step1aRetryPrep.json.actionKey,
        signature: await signPrepared(step1aPrepared),
      });
      expect(step1aSub.status, JSON.stringify(step1aSub.json)).toBe(200);
      expect(step1aSub.json.outcome).toMatchObject({ definite: true, accepted: true, order: { status: 'open' } });

      // Step 1b: SIGKILL svc-trade after insertOnce commits, before HTTP 200.
      const step1b = prepareOrder('BTC-PERP', 'step1b', '55100', '0.01');
      expectedCloids.push(step1b.cloid);
      const svcForStep1b = svcChild!;
      pgProxy.arm({
        mode: 'after_commit',
        sql: /INSERT INTO trade\.user_venue_actions/i,
        paramText: step1b.clientOrderKey,
        tagPrefix: 'INSERT',
        onTrigger: () => {
          process.kill(svcForStep1b.pid, 'SIGKILL');
        },
      });
      await expectDroppedByKill(postJson('/api/v1/venue/prepare', step1b.payload), svcForStep1b);

      const step1bStored = await db.sql<{ digest: string }[]>`
        SELECT digest FROM trade.user_venue_actions WHERE user_id = ${USER_ID} AND business_key = ${step1b.clientOrderKey}`;
      expect(step1bStored).toHaveLength(1);

      await startSvc();
      const step1bRetryPrep = await postJson('/api/v1/venue/prepare', step1b.payload);
      expect(step1bRetryPrep.status, JSON.stringify(step1bRetryPrep.json)).toBe(200);
      expect(step1bRetryPrep.json.reused).toBe(true);
      expect(step1bRetryPrep.json.signed).toBe(false);
      const step1bPrepared = decodeVenueWire<PreparedVenueAction>(step1bRetryPrep.json.prepared);
      expect(step1bPrepared.digest).toBe(step1bStored[0]!.digest);
      const step1bSub = await postJson('/api/v1/venue/submit', {
        actionKey: step1bRetryPrep.json.actionKey,
        signature: await signPrepared(step1bPrepared),
      });
      expect(step1bSub.status, JSON.stringify(step1bSub.json)).toBe(200);
      expect(step1bSub.json.outcome).toMatchObject({ definite: true, accepted: true, order: { status: 'open' } });

      // Step 2: SIGKILL svc-trade after prepare returns 200, before submit.
      const step2 = prepareOrder('BTC-PERP', 'step2', '55200', '0.01');
      expectedCloids.push(step2.cloid);
      const step2Prep = await postJson('/api/v1/venue/prepare', step2.payload);
      expect(step2Prep.status, JSON.stringify(step2Prep.json)).toBe(200);
      const step2Prepared = decodeVenueWire<PreparedVenueAction>(step2Prep.json.prepared);
      const step2Sig = await signPrepared(step2Prepared);

      await sigkill(svcChild!);
      await startSvc();

      const step2Sub = await postJson('/api/v1/venue/submit', { actionKey: step2Prep.json.actionKey, signature: step2Sig });
      expect(step2Sub.status, JSON.stringify(step2Sub.json)).toBe(200);
      expect(step2Sub.json.outcome).toMatchObject({ definite: true, accepted: true, order: { status: 'open' } });

      // Step 4a (place_order): venue-practice commits HTTP 200, Proxy A holds response and SIGKILLs svc-trade before recordOutcome.
      const step4a = prepareOrder('BTC-PERP', 'step4a', '55300', '0.01');
      expectedCloids.push(step4a.cloid);
      const step4aPrep = await postJson('/api/v1/venue/prepare', step4a.payload);
      expect(step4aPrep.status, JSON.stringify(step4aPrep.json)).toBe(200);
      const step4aKey = String(step4aPrep.json.actionKey);
      const step4aPrepared = decodeVenueWire<PreparedVenueAction>(step4aPrep.json.prepared);
      const step4aSig = await signPrepared(step4aPrepared);

      const svcForStep4a = svcChild!;
      venueProxy.arm({
        mode: 'kill-svc-after-venue-200',
        onTrigger: () => {
          process.kill(svcForStep4a.pid, 'SIGKILL');
        },
      });
      await expectDroppedByKill(postJson('/api/v1/venue/submit', { actionKey: step4aKey, signature: step4aSig }), svcForStep4a);

      await startSvc();
      const submitsBefore4a = venueProxy.forwardedSubmits.length;
      const step4aByKey = await getJson(`/api/v1/venue/orders/by-key?actionKey=${encodeURIComponent(step4aKey)}`);
      expect(step4aByKey.status, JSON.stringify(step4aByKey.json)).toBe(200);
      expect(step4aByKey.json).toMatchObject({ state: 'accepted', order: { venueClientOrderId: step4a.cloid, status: 'open' } });

      const step4aRetrySub = await postJson('/api/v1/venue/submit', { actionKey: step4aKey, signature: step4aSig });
      expect(step4aRetrySub.status, JSON.stringify(step4aRetrySub.json)).toBe(200);
      expect(step4aRetrySub.json.replayed).toBe(true);
      expect(step4aRetrySub.json.outcome).toMatchObject({ definite: true, accepted: true });
      expect(venueProxy.forwardedSubmits.length).toBe(submitsBefore4a);

      // Step 5: SIGKILL svc-trade after recordOutcome commits, before HTTP 200.
      const step5 = prepareOrder('BTC-PERP', 'step5', '55400', '0.01');
      expectedCloids.push(step5.cloid);
      const step5Prep = await postJson('/api/v1/venue/prepare', step5.payload);
      expect(step5Prep.status, JSON.stringify(step5Prep.json)).toBe(200);
      const step5Key = String(step5Prep.json.actionKey);
      const step5Prepared = decodeVenueWire<PreparedVenueAction>(step5Prep.json.prepared);
      const step5Sig = await signPrepared(step5Prepared);

      const svcForStep5 = svcChild!;
      pgProxy.arm({
        mode: 'after_commit',
        sql: /SET last_outcome =/i,
        paramText: step5Key,
        tagPrefix: 'SELECT',
        onTrigger: () => {
          process.kill(svcForStep5.pid, 'SIGKILL');
        },
      });
      await expectDroppedByKill(postJson('/api/v1/venue/submit', { actionKey: step5Key, signature: step5Sig }), svcForStep5);

      await startSvc();
      const venueCallsBefore5 = venueProxy.allRequests.length;
      const attemptsBefore5 = venueProxy.submitAttempts.length;
      const step5RetrySub = await postJson('/api/v1/venue/submit', { actionKey: step5Key, signature: step5Sig });
      expect(step5RetrySub.status, JSON.stringify(step5RetrySub.json)).toBe(200);
      expect(step5RetrySub.json.replayed).toBe(true);
      expect(step5RetrySub.json.outcome).toMatchObject({ definite: true, accepted: true, order: { status: 'open' } });
      // The restarted HTTP adapter reads /venue once to label the answer. No order read or send is needed.
      expect(venueProxy.allRequests.slice(venueCallsBefore5)).toEqual([{ method: 'GET', path: '/venue' }]);
      expect(venueProxy.submitAttempts).toHaveLength(attemptsBefore5);
      const connectedCalls = venueProxy.allRequests.length;
      const warmReplay = await postJson('/api/v1/venue/submit', { actionKey: step5Key, signature: step5Sig });
      expect(warmReplay).toEqual(step5RetrySub);
      expect(venueProxy.allRequests.length).toBe(connectedCalls);
      expect(venueProxy.submitAttempts).toHaveLength(attemptsBefore5);

      // Step 6: SIGKILL venue-practice itself after SQLite WAL COMMIT before HTTP reply reaches svc-trade.
      const step6 = prepareOrder('BTC-PERP', 'step6', '55500', '0.01');
      expectedCloids.push(step6.cloid);
      const step6Prep = await postJson('/api/v1/venue/prepare', step6.payload);
      expect(step6Prep.status, JSON.stringify(step6Prep.json)).toBe(200);
      const step6Key = String(step6Prep.json.actionKey);
      const step6Prepared = decodeVenueWire<PreparedVenueAction>(step6Prep.json.prepared);
      const step6Sig = await signPrepared(step6Prepared);

      const venueToKill = venueChild!;
      venueProxy.arm({
        mode: 'kill-venue-after-venue-200',
        onTrigger: async () => {
          await sigkill(venueToKill);
        },
      });
      const step6First = await postJson('/api/v1/venue/submit', { actionKey: step6Key, signature: step6Sig });
      expect(step6First.status, JSON.stringify(step6First.json)).toBe(200);
      expect(step6First.json.outcome).toEqual({ definite: false, reason: 'connection_lost' });

      // Restart venue-practice on the EXACT same SQLite file (WAL recovery) and point Proxy A at the new port.
      const restartedVenue = await startVenue();
      venueProxy.setTargetPort(restartedVenue.port);

      const submitsBefore6 = venueProxy.forwardedSubmits.length;
      const step6Retry = await postJson('/api/v1/venue/submit', { actionKey: step6Key, signature: step6Sig });
      expect(step6Retry.status, JSON.stringify(step6Retry.json)).toBe(200);
      expect(step6Retry.json.outcome).toMatchObject({
        definite: true,
        accepted: true,
        order: { venueClientOrderId: step6.cloid, status: 'open' },
      });
      expect(venueProxy.forwardedSubmits.length).toBe(submitsBefore6);

      // --- Phase 3: Move the clock on to the end of the Step 3 & Step 4b sending_until leases, then complete both ---
      const clock = clockOf(clockFile);
      const [leases] = await db.sql<{ end: Date }[]>`
        SELECT max(sending_until) AS end FROM trade.user_venue_actions
        WHERE user_id = ${USER_ID} AND business_key = ANY(${[step3Key, step4bActionKey]})`;
      writeFileSync(clockFile, String(Math.max(0, leases!.end.getTime() - Date.now())));
      await expect
        .poll(
          async () => {
            const [row] = await db.sql<{ expired: boolean }[]>`
              SELECT bool_and(sending_until <= ${clock()}) AS expired
              FROM trade.user_venue_actions
              WHERE user_id = ${USER_ID} AND business_key = ANY(${[step3Key, step4bActionKey]})`;
            return row?.expired === true;
          },
          { timeout: 45_000, interval: 250 },
        )
        .toBe(true);

      // Complete Step 3: persisted signed bytes finally reach venue-practice once and succeed.
      const step3Retry = await postJson('/api/v1/venue/submit', { actionKey: step3Key, signature: step3Sig });
      expect(step3Retry.status, JSON.stringify(step3Retry.json)).toBe(200);
      expect(step3Retry.json.replayed).toBe(false);
      expect(step3Retry.json.outcome).toMatchObject({
        definite: true,
        accepted: true,
        order: { venueClientOrderId: step3.cloid, status: 'open' },
      });

      // Complete Step 4b (replace_order): settleUnanswered says accepted (never lapsed), and submit reconciles with 0 extra venue submits.
      const submitsBefore4b = venueProxy.forwardedSubmits.length;
      const step4bSettled = await postJson('/_test/settle', { actionKey: step4bActionKey });
      expect(step4bSettled.status, JSON.stringify(step4bSettled.json)).toBe(200);
      expect(step4bSettled.json).toEqual({ state: 'accepted', detail: null });

      const step4bRetry = await postJson('/api/v1/venue/submit', { actionKey: step4bActionKey, signature: step4bSig });
      expect(step4bRetry.status, JSON.stringify(step4bRetry.json)).toBe(200);
      expect(step4bRetry.json.replayed).toBe(false);
      expect(step4bRetry.json.readBack).toBeNull();
      expect(step4bRetry.json.outcome).toMatchObject({
        definite: true,
        accepted: true,
        order: { venueClientOrderId: step4bNewCloid, status: 'open' },
      });
      const step4bOutcome = decodeVenueWire<VenueSubmitOutcome>(step4bRetry.json.outcome);
      expect(step4bOutcome.definite && step4bOutcome.accepted && step4bOutcome.legs?.[1]?.accepted).toBe(true);
      expect(venueProxy.forwardedSubmits.length).toBe(submitsBefore4b);

      // Subsequent submit replays from store with zero extra submits.
      const step4bReplay = await postJson('/api/v1/venue/submit', { actionKey: step4bActionKey, signature: step4bSig });
      expect(step4bReplay.status).toBe(200);
      expect(step4bReplay.json.replayed).toBe(true);
      expect(venueProxy.forwardedSubmits.length).toBe(submitsBefore4b);

      // --- Phase 4: Independent Oracle Verification ---

      // 1. Live POST /order-history directly on venue-practice (bypassing svc-trade).
      const histRes = await fetch(`http://127.0.0.1:${venueChild!.port}/order-history`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(encodeVenueWire({ account: { venueId, owner, subAccount: null } })),
      });
      expect(histRes.status).toBe(200);
      const history = decodeVenueWire<{ value: readonly UserVenueOrderRecord[] }>(await histRes.json());
      expect(history.value).toHaveLength(expectedCloids.length);
      const historyCloids = history.value.map((r) => r.order.venueClientOrderId).sort();
      expect(historyCloids).toEqual([...expectedCloids].sort());
      expect(history.value.find((r) => r.order.venueClientOrderId === origReplace.cloid)?.order.status).toBe('canceled');
      for (const rec of history.value) {
        if (rec.order.venueClientOrderId !== origReplace.cloid) {
          expect(rec.order.status).toBe('open');
        }
      }

      // 2. Proxy A recorded /submit log: ZERO fresh-nonce duplicate cloids ever sent by svc-trade.
      const noncesByCloid = new Map<string, Set<string>>();
      for (const attempt of venueProxy.submitAttempts) {
        for (const cloid of attempt.cloids) {
          const seen = noncesByCloid.get(cloid) ?? new Set<string>();
          seen.add(attempt.nonce);
          noncesByCloid.set(cloid, seen);
        }
      }
      expect([...noncesByCloid.keys()].sort()).toEqual([...expectedCloids].sort());
      for (const [cloid, nonces] of noncesByCloid) {
        expect(nonces.size, `duplicate fresh nonce sent for ${cloid}`).toBe(1);
      }
      expect(venueProxy.forwardedSubmits).toHaveLength(expectedCloids.length);

      // 3. Zero orphaned rows in trade.user_venue_market_claims on Postgres.
      const remainingClaims = await db.sql`SELECT * FROM trade.user_venue_market_claims`;
      expect(remainingClaims).toEqual([]);

      // 4. Direct read-only SQLite inspection of practice-accounts.sqlite after stopping Child 1.
      await stopClean(svcChild);
      await stopClean(venueChild);
      const roDb = new DatabaseSync(sqliteFile, { readOnly: true });
      try {
        const orderRows = roDb.prepare('SELECT cloid, live, body FROM orders ORDER BY cloid').all() as {
          cloid: string;
          live: number;
          body: string;
        }[];
        expect(orderRows).toHaveLength(expectedCloids.length);
        expect(orderRows.map((r) => r.cloid).sort()).toEqual([...expectedCloids].sort());
        expect(orderRows.find((r) => r.cloid === origReplace.cloid)?.live).toBe(0);
        for (const row of orderRows) {
          if (row.cloid !== origReplace.cloid) expect(row.live).toBe(1);
        }

        const actionRows = roDb.prepare('SELECT nonce, digest, outcome FROM actions ORDER BY nonce').all() as {
          nonce: string;
          digest: string;
          outcome: string;
        }[];
        // +1 for the initial approve_builder_fee action committed during beforeAll setup.
        expect(actionRows).toHaveLength(expectedCloids.length + 1);
        expect(new Set(actionRows.map((r) => r.nonce)).size).toBe(expectedCloids.length + 1);
        for (const row of actionRows) {
          const parsed = JSON.parse(row.outcome) as { definite?: boolean; accepted?: boolean };
          expect(parsed.definite).toBe(true);
          expect(parsed.accepted).toBe(true);
        }
      } finally {
        roDb.close();
      }
    });

    /** Trading and the exchange as they begin, whatever the scene before did to them. */
    const anew = async (plant = '') => {
      await stopClean(svcChild);
      if (!venueChild || venueChild.proc.exitCode !== null || venueChild.proc.signalCode !== null) {
        venueProxy.setTargetPort((await startVenue()).port);
      }
      await startSvc(plant);
    };
    /** One order, made ready by the trading that runs now. */
    const ready = async (tag: string, symbol = 'ETH-PERP') => {
      const order = prepareOrder(symbol, tag, '2700', '0.05');
      const made = await postJson('/api/v1/venue/prepare', order.payload);
      expect(made.status, JSON.stringify(made.json)).toBe(200);
      const body = {
        actionKey: String(made.json.actionKey),
        signature: await signPrepared(decodeVenueWire<PreparedVenueAction>(made.json.prepared)),
      };
      const press = async (to: RunningChild) => {
        const res = await fetch(`http://127.0.0.1:${to.port}/api/v1/venue/submit`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        return { status: res.status, json: (await res.json()) as Record<string, unknown> };
      };
      return { ...order, press, sends: () => venueProxy.submitAttempts.filter((one) => one.cloids.includes(order.cloid)) };
    };
    type Ready = Awaited<ReturnType<typeof ready>>;
    const isYes = (said: { json: Record<string, unknown> }) =>
      (said.json.outcome as { definite?: boolean; accepted?: boolean } | undefined)?.accepted === true;
    /** As a person's app: asks again until there is a yes. How long that took. */
    const untilYes = async ({ press }: Ready, to: RunningChild): Promise<number> => {
      const from = Date.now();
      let said: unknown;
      await expect
        .poll(
          async () => {
            const heard = await press(to);
            said = heard.json;
            return isYes(heard);
          },
          { timeout: 20_000, interval: 100 },
        )
        .toBe(true)
        .catch((cause) => {
          throw new Error(`still no yes: ${JSON.stringify(said)}`, { cause });
        });
      return Date.now() - from;
    };
    const atTheExchange = async (cloid: string) => {
      const res = await fetch(`http://127.0.0.1:${venueChild!.port}/order-history`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(encodeVenueWire({ account: { venueId, owner, subAccount: null } })),
      });
      const { value } = decodeVenueWire<{ value: readonly UserVenueOrderRecord[] }>(await res.json());
      return value.filter((one) => one.order.venueClientOrderId === cloid).length;
    };
    const gate = () => {
      let open = () => {};
      return { over: new Promise<void>((done) => (open = done)), open: () => open() };
    };
    const signal = (child: RunningChild, name: NodeJS.Signals) => void process.kill(child.pid, name);

    it('an order whose process died is free again in seconds: what never went out goes at once, what did is waited for, and each is there once', async () => {
      await anew();
      // It died before the order was signed here.
      const unsigned = await ready('dead-unsigned');
      const first = svcChild!;
      pgProxy.arm({ mode: 'before_send', sql: /SET signature =/i, onTrigger: () => signal(first, 'SIGKILL') });
      await expectDroppedByKill(unsigned.press(first), first);
      expect(await untilYes(unsigned, await startSvc())).toBeLessThan(SENDER_TIMES.silentMs + 2_500);
      expect(unsigned.sends()).toHaveLength(1);

      // It died after it was signed and before it went out.
      const signed = await ready('dead-signed');
      const second = svcChild!;
      pgProxy.arm({ mode: 'before_send', sql: /SET goes_out_at =/i, onTrigger: () => signal(second, 'SIGKILL') });
      await expectDroppedByKill(signed.press(second), second);
      expect(await untilYes(signed, await startSvc())).toBeLessThan(SENDER_TIMES.silentMs + 2_500);
      expect(signed.sends()).toHaveLength(1);

      // It died with the order on its way, which may still arrive. Until it can't any more nothing goes out again.
      const sent = await ready('dead-sent');
      const third = svcChild!;
      venueProxy.arm({ mode: 'kill-svc-before-forward', onTrigger: () => signal(third, 'SIGKILL') });
      await expectDroppedByKill(sent.press(third), third);
      const fourth = await startSvc();
      expect(await untilYes(sent, fourth)).toBeLessThan(LANDS_MS + 2_500);
      const [lost, again] = sent.sends();
      expect(sent.sends()).toHaveLength(2);
      expect(again!.nonce).toBe(lost!.nonce);
      expect(again!.at - lost!.at).toBeGreaterThanOrEqual(LANDS_MS - 250);

      // It died with the answer in its hand: the exchange says what became of it, and nothing goes out.
      const landed = await ready('dead-landed');
      venueProxy.arm({ mode: 'kill-svc-after-venue-200', onTrigger: () => signal(fourth, 'SIGKILL') });
      await expectDroppedByKill(landed.press(fourth), fourth);
      expect(await untilYes(landed, await startSvc())).toBeLessThan(SENDER_TIMES.silentMs + 2_500);
      expect(landed.sends()).toHaveLength(1);

      for (const one of [unsigned, signed, sent, landed]) expect(await atTheExchange(one.cloid)).toBe(1);
    });

    /** The first trading has the order on its way to the exchange, and a second one runs beside it. What the second gets while the first lives. */
    const beside = async (tag: string, { plant = '', frozen = false } = {}) => {
      await anew();
      const order = await ready(tag);
      const [first, hold, out] = [svcChild!, gate(), gate()];
      venueProxy.arm({ mode: 'hold', held: hold.over, onTrigger: out.open });
      const mine = order.press(first);
      await out.over;
      const second = await startSvc(plant);
      if (frozen) signal(first, 'SIGSTOP');
      const until = Date.now() + SENDER_TIMES.silentMs + 1_500;
      const heard = new Set<unknown>();
      // The person presses on, until it went out a second time or the time is over in which a dead one would be let go.
      const pressed = async () => {
        const said = await order.press(second);
        heard.add(said.json.intafacedCode ?? said.json.outcome);
        return Date.now() >= until || order.sends().length > 1;
      };
      await expect.poll(pressed, { timeout: 20_000, interval: 100 }).toBe(true);
      const sends = order.sends().length;
      if (frozen) signal(first, 'SIGCONT');
      hold.open();
      const said = await mine;
      await stopClean(first);
      return { order, heard: [...heard], sends, said };
    };

    it('an order of a living process is never let go, not even of a frozen one', async () => {
      for (const frozen of [false, true]) {
        const { order, heard, sends, said } = await beside(`living-${frozen}`, { frozen });
        expect(heard).toEqual(['idempotency.in_progress']);
        expect(sends).toBe(1);
        expect(isYes(said), JSON.stringify(said.json)).toBe(true);
        expect(order.sends()).toHaveLength(1);
        expect(await atTheExchange(order.cloid)).toBe(1);
      }
    });

    /** The first trading stops right before its last question, is taken for dead although it isn't, and comes back when the order is settled. */
    const late = async (tag: string, plant = '') => {
      await anew(plant);
      const order = await ready(tag);
      const [first, hold, asked] = [svcChild!, gate(), gate()];
      pgProxy.arm({ mode: 'hold', held: hold.over, sql: /SET goes_out_at =/i, onTrigger: asked.open });
      const mine = order.press(first);
      await asked.over;
      signal(first, 'SIGSTOP');
      // Its lock goes with its connection, which a frozen process can't open again.
      await db.sql`SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND granted AND objsubid = 1
        AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
      const second = await startSvc();
      await untilYes(order, second);
      const before = order.sends().length;
      hold.open();
      signal(first, 'SIGCONT');
      const said = await mine;
      await stopClean(first);
      return { order, before, said };
    };

    it('a process that comes back late sends nothing any more, and hears what became of its order', async () => {
      const { order, before, said } = await late('late');
      expect(before).toBe(1);
      expect(order.sends()).toHaveLength(1);
      expect(isYes(said), JSON.stringify(said.json)).toBe(true);
      expect(await atTheExchange(order.cloid)).toBe(1);
    });

    /** What a person presses. Each of them in the market where the one before left nothing behind. */
    const presses = (key: string): Record<string, Record<string, unknown>> => {
      const order = { kind: 'place_order', symbol: 'ETH-PERP', clientOrderKey: key, builderFee: null, reduceOnly: false, amount: '0.05' };
      const market = { ...order, type: 'market', timeInForce: 'IOC' };
      return {
        limit: { ...order, side: 'buy', type: 'limit', price: '2700', timeInForce: 'GTC' },
        market: { ...market, side: 'buy', price: '3010' },
        close: { ...market, side: 'sell', price: '2990', reduceOnly: true },
        leverage: { kind: 'update_leverage', symbol: 'ETH-PERP', leverageBps: 30_000, marginMode: 'cross' },
      };
    };
    const signedPress = async (kind: string, tag: string) => {
      const key = `${kind === 'leverage' ? 'leverage' : 'order'}:${owner}:kill:${tag}`;
      const made = await postJson('/api/v1/venue/prepare', { owner, signer, actionKey: key, intent: presses(key)[kind] });
      expect(made.status, JSON.stringify(made.json)).toBe(200);
      const prepared = decodeVenueWire<PreparedVenueAction>(made.json.prepared);
      const actionKey = String(made.json.actionKey);
      const signature = await signPrepared(prepared);
      return {
        actionKey,
        press: () => postJson('/api/v1/venue/submit', { actionKey, signature }),
        // Only asked, never pressed again: that is all the page does by itself.
        became: async () => (await postJson('/_test/settle', { actionKey })).json.state,
        sends: () => venueProxy.submitAttempts.filter((one) => one.nonce === prepared.nonce).length,
      };
    };
    type Press = Awaited<ReturnType<typeof signedPress>>;
    const MARKS = /SET goes_out_at =/i;
    const killedAt = async (mode: 'before_send' | 'after_commit', one: Press) => {
      const now = svcChild!;
      pgProxy.arm({
        mode,
        sql: MARKS,
        ...(mode === 'after_commit' ? { tagPrefix: 'UPDATE' } : {}),
        onTrigger: () => signal(now, 'SIGKILL'),
      });
      await expectDroppedByKill(one.press(), now);
    };
    const withinSeconds = { timeout: SENDER_TIMES.silentMs + 2_500, interval: 100 };
    const inMarkets = async () => (await db.sql`SELECT 1 FROM trade.user_venue_market_claims`).length;

    // Catches: a person who only waits looks at "Unconfirmed" for two minutes, and can't close, although nothing was ever sent.
    it('who only asks hears in seconds that nothing was sent, and can press again', async () => {
      await anew();
      const sendsAll = () => venueProxy.submitAttempts.length;
      for (const kind of ['leverage', 'limit', 'market', 'close']) {
        const lost = await signedPress(kind, `asks-${kind}`);
        const before = sendsAll();
        await killedAt('before_send', lost);
        await startSvc();
        await expect.poll(lost.became, withinSeconds).toBe('never_sent');
        expect(await inMarkets(), kind).toBe(0);
        // A second window, and the very same press coming late.
        expect(await lost.became()).toBe('never_sent');
        expect((await lost.press()).json.outcome).toMatchObject({ accepted: false, refusal: { code: 'never_sent' } });
        expect(sendsAll()).toBe(before);

        const again = await signedPress(kind, `asks-${kind}-again`);
        expect(isYes(await again.press()), kind).toBe(true);
        expect([lost.sends(), again.sends()]).toEqual([0, 1]);
      }
    });

    it('the next press alone frees the market, also when trading died twice', async () => {
      await anew();
      const lost = await signedPress('market', 'twice');
      await killedAt('before_send', lost);
      await startSvc();
      const claimed = async () => {
        const [row] = await db.sql`
          SELECT 1 FROM trade.user_venue_actions a JOIN trade.order_senders s ON s.id = a.sending_by
          WHERE a.business_key = ${lost.actionKey} AND s.seen_at > clock_timestamp() - ${SENDER_TIMES.silentMs} * interval '1 millisecond'`;
        return row === undefined;
      };
      await expect.poll(claimed, withinSeconds).toBe(true);
      await killedAt('before_send', lost);
      await startSvc();
      const key = `order:${owner}:kill:after-twice`;
      const prepares = async () =>
        (await postJson('/api/v1/venue/prepare', { owner, signer, actionKey: key, intent: presses(key).market })).status;
      await expect.poll(prepares, withinSeconds).toBe(200);
      await postJson('/_test/settle', { actionKey: key });
      expect(await lost.became()).toBe('never_sent');
      expect(lost.sends()).toBe(0);
    });

    // Catches: "never sent" of an order that may be on its way, after which the person sends a second one.
    it('once it may have left, nobody says that it was never sent', async () => {
      await anew();
      const holdsOn = async (one: Press, tag: string) => {
        const until = Date.now() + SENDER_TIMES.silentMs + 1_500;
        const heard = new Set<unknown>();
        await expect.poll(async () => (heard.add(await one.became()), Date.now() >= until), { timeout: 20_000, interval: 100 }).toBe(true);
        expect([...heard], tag).toEqual(['waiting']);
      };
      const besideIt = async (tag: string) => {
        const key = `order:${owner}:kill:beside-${tag}`;
        return (await postJson('/api/v1/venue/prepare', { owner, signer, actionKey: key, intent: presses(key).limit })).status;
      };
      // Its note was written and not one byte left. Nobody can tell that from one that did leave.
      const noted = await signedPress('limit', 'noted');
      await killedAt('after_commit', noted);
      await startSvc();
      await holdsOn(noted, 'noted');
      expect(noted.sends()).toBe(0);
      expect(await besideIt('noted')).toBe(409);
      await untilPressed(noted);
      expect(noted.sends()).toBe(1);

      // An older version signed it, which wrote no such note.
      const older = await signedPress('limit', 'older');
      await killedAt('before_send', older);
      await db.sql`UPDATE trade.user_venue_actions SET sends_noted = NULL WHERE business_key = ${older.actionKey}`;
      await startSvc();
      await holdsOn(older, 'older');
      await untilPressed(older);

      // The one that has it still lives, and is only slow.
      const slow = await signedPress('limit', 'slow');
      const [hold, asked] = [gate(), gate()];
      pgProxy.arm({ mode: 'hold', held: hold.over, sql: MARKS, onTrigger: asked.open });
      const mine = slow.press();
      await asked.over;
      await holdsOn(slow, 'slow');
      expect(await besideIt('slow')).toBe(409);
      hold.open();
      expect(isYes(await mine)).toBe(true);
      expect(slow.sends()).toBe(1);
    });
    const untilPressed = (one: Press) => expect.poll(async () => isYes(await one.press()), { timeout: 20_000, interval: 100 }).toBe(true);

    it('whoever was taken for dead and comes back after "never sent" sends nothing', async () => {
      await anew();
      const order = await signedPress('limit', 'back-late');
      const [first, hold, asked] = [svcChild!, gate(), gate()];
      pgProxy.arm({ mode: 'hold', held: hold.over, sql: MARKS, onTrigger: asked.open });
      const mine = order.press();
      await asked.over;
      signal(first, 'SIGSTOP');
      await db.sql`SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND granted AND objsubid = 1
        AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`;
      await startSvc();
      await expect.poll(order.became, withinSeconds).toBe('never_sent');
      hold.open();
      signal(first, 'SIGCONT');
      expect((await mine).json.outcome).toMatchObject({ accepted: false, refusal: { code: 'never_sent' } });
      await stopClean(first);
      expect(order.sends()).toBe(0);
    });

    it('planted: a lock let go too early and a late process that sends anyway are both seen', async () => {
      expect((await beside('planted-early', { plant: 'let go too early' })).sends).toBe(2);
      const { order } = await late('planted-late', 'sends anyway');
      expect(order.sends()).toHaveLength(2);
      // The exchange takes the same signed bytes once. That is the last line, and not the one these tests are about.
      expect(await atTheExchange(order.cloid)).toBe(1);
    });
  });
}
