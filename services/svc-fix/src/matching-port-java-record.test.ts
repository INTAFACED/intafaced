import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMarketLifecycleAdmissionProof, MATCHING_SUBMIT_ORDER } from '@intafaced/exchange-contract';
import { temurinJavaHome } from '../scripts/ensure-toolchain.mjs';
import { fixOrderId } from './matching-port.js';

/**
 * The Java acceptor (`MatchingSubmitPort.submit`, the code the FIX session runs) must put on the wire only a body
 * matching's own submit record accepts. The body Java posts is parsed with `MATCHING_SUBMIT_ORDER.input`, the schema
 * svc-matching's door is checked against, with no mock of the matching side. The order id is the GUID the TypeScript
 * port derives from `fix:<SenderCompID>:<ClOrdID>`, never the client's ClOrdID; with no lifecycle proof Java refuses
 * before any POST.
 */
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const javaSrc = join(root, 'src', 'main', 'java', 'io', 'intafaced', 'fix');
const cliSrc = join(root, 'src', 'test', 'java', 'io', 'intafaced', 'fix', 'S2sSignCli.java');
const SECRET = randomBytes(24).toString('hex');

/** A TEST proof, built by the contract's own constructor so its digest is computed, not typed. */
const PROOF = createMarketLifecycleAdmissionProof(
  {
    marketId: 'BTC-USDT',
    ruleVersion: 'test.rules.v1',
    instrumentId: 'BTC-USDT',
    instrumentVersion: 'test.instrument.v1',
    state: 'OPEN',
    reasonCategory: 'NORMAL',
    reasonCode: 'trade.lifecycle.ready',
    effectiveAt: '2026-08-25T16:00:00.000Z',
    observedAt: '2026-08-25T16:00:00.000Z',
    lastGoodState: 'OPEN',
    allowedActions: ['PLACE', 'PLACE_POST_ONLY'],
    transitionId: 'test.transition',
    evidenceRefs: ['test.evidence'],
  },
  'PLACE',
);

function findJavaHome(): string | null {
  const unpacked = temurinJavaHome(join(root, '.tools', 'jdk'));
  if (unpacked) return unpacked;
  return process.env.JAVA_HOME && existsSync(join(process.env.JAVA_HOME, 'bin', 'javac')) ? process.env.JAVA_HOME : null;
}

function bin(name: string): string {
  const home = findJavaHome();
  return home ? join(home, 'bin', name) : name;
}

let classes = '';

beforeAll(() => {
  classes = mkdtempSync(join(tmpdir(), 'svc-fix-java-record-'));
  const files = [
    'ServiceAuth',
    'ServiceKeys',
    'MatchingSubmitPort',
    'MatchingSubmitResult',
    'MatchingAck',
    'MatchingOrderCommand',
    'Json',
    'TradeLifecycleProof',
  ].map((name) => join(javaSrc, `${name}.java`));
  execFileSync(bin('javac'), ['-d', classes, ...files, cliSrc], { stdio: ['ignore', 'pipe', 'pipe'] });
}, 120_000);

afterAll(() => {
  if (classes) rmSync(classes, { recursive: true, force: true });
});

type Run = { posted: { url: string; body: string } | null; refusal: string | null };

function javaSubmits(clOrdId: string, proof: unknown): Run {
  try {
    const out = execFileSync(bin('java'), ['-cp', classes, 'io.intafaced.fix.S2sSignCli'], {
      env: {
        PATH: process.env.PATH ?? '',
        LANG: 'C.UTF-8',
        MATCHING_BASE_URL: 'http://matching.test',
        FIX_COMPID_ACCOUNT_JSON: '{"CLIENT":"acct-desk"}',
        INTERNAL_SERVICE_SECRET: SECRET,
        FIX_TEST_CLORDID: clOrdId,
        ...(proof === undefined ? {} : { FIX_TEST_LIFECYCLE_PROOF_JSON: JSON.stringify(proof) }),
      },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { posted: JSON.parse(out) as { url: string; body: string }, refusal: null };
  } catch (error) {
    const failed = error as { status?: number; stderr?: string };
    if (failed.status !== 3) throw error;
    return { posted: null, refusal: String(failed.stderr) };
  }
}

describe("Java live path posts only what matching's submit record accepts", () => {
  it(
    'a client ClOrdID that is not a GUID goes out as the GUID of its business key, with the proof, and parses',
    { timeout: 60_000 },
    () => {
      const run = javaSubmits('ORD-7', PROOF);
      expect(run.refusal).toBeNull();
      const body = JSON.parse(run.posted!.body) as Record<string, unknown>;
      expect(body.orderId).toBe(fixOrderId('CLIENT', 'ORD-7'));
      expect(body.lifecycleProof).toEqual(PROOF);
      const parsed = MATCHING_SUBMIT_ORDER.input.safeParse(body);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    },
  );

  it('Java and TypeScript derive the same order id for a non-ASCII ClOrdID', { timeout: 60_000 }, () => {
    const run = javaSubmits('订单-é-1', PROOF);
    expect((JSON.parse(run.posted!.body) as { orderId: string }).orderId).toBe(fixOrderId('CLIENT', '订单-é-1'));
  });

  it('with no lifecycle proof Java refuses by name and posts nothing', { timeout: 60_000 }, () => {
    const run = javaSubmits('ORD-8', undefined);
    expect(run.posted).toBeNull();
    expect(run.refusal).toMatch(/^matching_lifecycle_proof_unavailable: /);
  });
});
