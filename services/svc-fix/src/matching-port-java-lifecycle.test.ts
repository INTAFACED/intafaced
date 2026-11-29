import { execFile, execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { verifyServiceHeaders } from '@intafaced/contracts';
import { createMarketLifecycleAdmissionProof, MATCHING_SUBMIT_ORDER } from '@intafaced/exchange-contract';
import { temurinJavaHome } from '../scripts/ensure-toolchain.mjs';

/**
 * The FIX acceptor as it runs (`MatchingSubmitPort.fromEnv`, real HTTP) asks svc-trade, the market lifecycle
 * owner, for the admission proof before each submit, and sends matching the order on the market svc-trade names with
 * that proof. A halted market refuses by its own name and nothing reaches matching. svc-trade and svc-matching are
 * stand-ins on loopback; the body matching gets is parsed with matching's own submit record.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const javaSrc = join(root, 'src', 'main', 'java', 'io', 'intafaced', 'fix');
const cliSrc = join(root, 'src', 'test', 'java', 'io', 'intafaced', 'fix', 'FixSubmitCli.java');
const SECRET = randomBytes(24).toString('hex');
const MARKET_ID = '0b6f3c1e-2a4d-4e8f-9c7b-5d1a2e3f4a5b';
const run = promisify(execFile);

function snapshot(state: 'OPEN' | 'HALTED') {
  return {
    marketId: MARKET_ID,
    ruleVersion: 'test.rules.v1',
    instrumentId: 'BTC-USDT',
    instrumentVersion: 'test.instrument.v1',
    state,
    reasonCategory: 'NORMAL',
    reasonCode: 'trade.lifecycle.ready',
    effectiveAt: '2026-08-25T16:00:00.000Z',
    observedAt: '2026-08-25T16:00:00.000Z',
    lastGoodState: 'OPEN',
    allowedActions: ['PLACE', 'PLACE_POST_ONLY'],
    transitionId: 'test.transition',
    evidenceRefs: ['test.evidence'],
  } as const;
}

function findJavaHome(): string | null {
  const unpacked = temurinJavaHome(join(root, '.tools', 'jdk'));
  if (unpacked) return unpacked;
  return process.env.JAVA_HOME && existsSync(join(process.env.JAVA_HOME, 'bin', 'javac')) ? process.env.JAVA_HOME : null;
}

function bin(name: string): string {
  const home = findJavaHome();
  return home ? join(home, 'bin', name) : name;
}

type Seen = { url: string; body: string; headers: IncomingMessage['headers'] };
let classes = '';
let trade: Server;
let matching: Server;
const tradeSeen: Seen[] = [];
const matchingSeen: Seen[] = [];

function listen(server: Server): Promise<string> {
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)),
  );
}

function read(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let text = '';
    req.setEncoding('utf8');
    req.on('data', (chunk: string) => (text += chunk));
    req.on('end', () => resolve(text));
  });
}

let tradeUrl = '';
let matchingUrl = '';

beforeAll(async () => {
  classes = mkdtempSync(join(tmpdir(), 'svc-fix-java-lifecycle-'));
  const files = [
    'ServiceAuth',
    'ServiceKeys',
    'MatchingSubmitPort',
    'MatchingSubmitResult',
    'MatchingAck',
    'MatchingOrderCommand',
    'Json',
    'TradeLifecycleProof',
  ]
    .map((name) => join(javaSrc, `${name}.java`))
    .filter((file) => existsSync(file));
  execFileSync(bin('javac'), ['-d', classes, ...files, cliSrc], { stdio: ['ignore', 'pipe', 'pipe'] });
  trade = createServer((req, res) => {
    void read(req).then((body) => {
      tradeSeen.push({ url: req.url ?? '', body, headers: req.headers });
      const input = JSON.parse(body) as { symbol: string; action: 'PLACE' | 'PLACE_POST_ONLY' };
      res.setHeader('content-type', 'application/json');
      if (input.symbol === 'HALT/USDT') {
        res.statusCode = 409;
        res.end(JSON.stringify({ code: 'trade.market_halted', message: 'market HALT/USDT lifecycle refuses PLACE: trade.market_halted' }));
        return;
      }
      res.end(JSON.stringify({ marketId: MARKET_ID, proof: createMarketLifecycleAdmissionProof(snapshot('OPEN'), input.action) }));
    });
  });
  matching = createServer((req, res) => {
    void read(req).then((body) => {
      matchingSeen.push({ url: req.url ?? '', body, headers: req.headers });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ accepted: true, sequence: 7 }));
    });
  });
  tradeUrl = await listen(trade);
  matchingUrl = await listen(matching);
}, 120_000);

afterAll(() => {
  trade?.close();
  matching?.close();
  if (classes) rmSync(classes, { recursive: true, force: true });
});

beforeEach(() => {
  tradeSeen.length = 0;
  matchingSeen.length = 0;
});

async function submit(order: { symbol: string; tif?: string }): Promise<{ ok: true; out: string } | { ok: false; refusal: string }> {
  try {
    const { stdout } = await run(bin('java'), ['-cp', classes, 'io.intafaced.fix.FixSubmitCli'], {
      env: {
        PATH: process.env.PATH ?? '',
        LANG: 'C.UTF-8',
        MATCHING_BASE_URL: matchingUrl,
        TRADE_URL: tradeUrl,
        FIX_COMPID_ACCOUNT_JSON: '{"CLIENT":"acct-desk"}',
        INTERNAL_SERVICE_SECRET: SECRET,
        FIX_TEST_SYMBOL: order.symbol,
        FIX_TEST_TIF: order.tif ?? 'GTC',
      },
      encoding: 'utf8',
    });
    return { ok: true, out: stdout };
  } catch (error) {
    const failed = error as { code?: number; stderr?: string };
    if (failed.code !== 3) throw error;
    return { ok: false, refusal: String(failed.stderr) };
  }
}

describe('the live FIX acceptor gets its lifecycle proof from svc-trade', () => {
  it('a NewOrderSingle reaches matching on the market svc-trade names, with a proof matching accepts', { timeout: 60_000 }, async () => {
    const result = await submit({ symbol: 'BTC/USDT' });
    expect(result).toEqual({ ok: true, out: '7' });
    expect(tradeSeen).toHaveLength(1);
    expect(JSON.parse(tradeSeen[0]!.body)).toEqual({ symbol: 'BTC/USDT', action: 'PLACE', orderType: 'limit' });
    expect(verifyServiceHeaders(tradeSeen[0]!.headers, SECRET, { rawBody: tradeSeen[0]!.body, mode: 'require' }).service).toBe('svc-fix');
    expect(matchingSeen).toHaveLength(1);
    expect(matchingSeen[0]!.url).toBe(`/markets/${MARKET_ID}/orders`);
    const body = MATCHING_SUBMIT_ORDER.input.safeParse(JSON.parse(matchingSeen[0]!.body));
    expect(body.success, JSON.stringify(body.error?.issues)).toBe(true);
    expect(body.data?.lifecycleProof).toEqual(createMarketLifecycleAdmissionProof(snapshot('OPEN'), 'PLACE'));
  });

  it('a post-only order asks for, and carries, a PLACE_POST_ONLY proof', { timeout: 60_000 }, async () => {
    const result = await submit({ symbol: 'BTC/USDT', tif: 'PO' });
    expect(result.ok).toBe(true);
    expect(JSON.parse(tradeSeen[0]!.body)).toMatchObject({ action: 'PLACE_POST_ONLY' });
    expect((JSON.parse(matchingSeen[0]!.body) as { lifecycleProof: { action: string } }).lifecycleProof.action).toBe('PLACE_POST_ONLY');
  });

  it('a halted market refuses by its own name, and nothing reaches matching', { timeout: 60_000 }, async () => {
    const result = await submit({ symbol: 'HALT/USDT' });
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.refusal).toMatch(/^trade\.market_halted: /);
    expect(matchingSeen).toHaveLength(0);
  });
});
