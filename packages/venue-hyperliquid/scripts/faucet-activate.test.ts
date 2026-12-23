import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keccak256, toHex, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { type FetchLike } from '../src/index.js';
import { ActivationRefusal, HL_MAINNET_API_URL, HL_TESTNET_DRIP_URL, MainnetOnce, runActivate } from './faucet-activate.js';

const NOW = Date.UTC(2026, 10, 27, 7, 0, 0);
const FUNDER: Hex = keccak256(toHex('intafaced TEST hl activate funder'));
const FRESH: Hex = keccak256(toHex('intafaced TEST hl activate fresh'));
const FUNDER_ADDR = privateKeyToAccount(FUNDER).address.toLowerCase();
const FRESH_ADDR = privateKeyToAccount(FRESH).address.toLowerCase();
const MAIN_TOKEN = '0x6d1e7cde53ba9467b783cb7c530ce054';
const TEST_TOKEN = '0xeb62eee3685fc4c43992febcd9e75443';

let emptyActivationsDir = '';
let emptyActivationsFile = '';
beforeAll(() => {
  emptyActivationsDir = mkdtempSync(join(tmpdir(), 'hl-faucet-test-'));
  emptyActivationsFile = join(emptyActivationsDir, 'faucet-activations.json');
  writeFileSync(emptyActivationsFile, JSON.stringify({ maxRunsEver: 2, activations: [] }));
});
afterAll(() => {
  if (emptyActivationsDir) rmSync(emptyActivationsDir, { recursive: true, force: true });
});

interface NetOpts {
  mainFunder?: number;
  mainAnswer?: unknown;
  fee?: number;
  claimsBeforePay?: number;
  dripLagPolls?: number;
  dripToSpot?: boolean;
  testSpotMetaTokens?: { name?: unknown; tokenId?: unknown; index?: unknown }[];
  handbackFailures?: { status: number; debitAnyway?: boolean }[];
  drip?: number;
}

function fakeNet(o: NetOpts = {}) {
  const main = new Map<string, number>([[FUNDER_ADDR, o.mainFunder ?? 5.91]]);
  const testSpot = new Map<string, number>([[FUNDER_ADDR, 199]]);
  const testPerps = new Map<string, number>();
  const mainSent: Record<string, unknown>[] = [];
  const testSent: Record<string, unknown>[] = [];
  let claims = 0;
  let dripPaidAtPoll = -1;
  let freshReads = 0;
  let handbackAttempt = 0;
  const ok = (v: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(v) });
  const fetch: FetchLike = async (url, init) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    if (url === `${HL_MAINNET_API_URL}/exchange`) {
      mainSent.push(body);
      const answer = o.mainAnswer ?? { status: 'ok', response: { type: 'default' } };
      if ((answer as { status?: string }).status === 'ok') {
        const a = body.action as Record<string, string>;
        main.set(a.destination!, (main.get(a.destination!) ?? 0) + Number(a.amount));
        main.set(FUNDER_ADDR, main.get(FUNDER_ADDR)! - Number(a.amount) - (o.fee ?? 1));
      }
      return ok(answer);
    }
    if (url === `${HL_MAINNET_API_URL}/info`) {
      if (body.type === 'spotMeta') return ok({ tokens: [{ name: 'USDC', tokenId: MAIN_TOKEN, index: 0 }] });
      if (body.type === 'spotClearinghouseState') {
        const have = main.get(String(body.user));
        return ok({ balances: have === undefined ? [] : [{ coin: 'USDC', total: String(have), hold: '0.0' }] });
      }
    }
    if (url === HL_TESTNET_DRIP_URL && body.type === 'claimDrip') {
      claims += 1;
      if (!main.has(String(body.user)) || claims <= (o.claimsBeforePay ?? 0)) return ok('User does not exist on mainnet');
      if (o.dripLagPolls) {
        if (dripPaidAtPoll < 0) dripPaidAtPoll = freshReads + o.dripLagPolls;
      } else {
        const target = o.dripToSpot ? testSpot : testPerps;
        target.set(String(body.user), o.drip ?? 1000);
      }
      return ok({ status: 'ok' });
    }
    if (url.endsWith('/exchange')) {
      testSent.push(body);
      const a = body.action as Record<string, string>;
      const fail = o.handbackFailures?.[handbackAttempt];
      handbackAttempt += 1;
      const move = () => {
        const src = o.dripToSpot ? testSpot : testPerps;
        src.set(FRESH_ADDR, (src.get(FRESH_ADDR) ?? 0) - Number(a.amount));
        testSpot.set(a.destination!, (testSpot.get(a.destination!) ?? 0) + Number(a.amount));
      };
      if (fail) {
        if (fail.debitAnyway) move();
        return { ok: false, status: fail.status, text: async () => `HTTP ${fail.status}` };
      }
      move();
      return ok({ status: 'ok', response: { type: 'default' } });
    }
    if (url.endsWith('/info')) {
      if (body.type === 'userAbstraction') return ok(String(body.user) === FUNDER_ADDR ? 'unifiedAccount' : 'default');
      if (body.type === 'clearinghouseState') {
        if (String(body.user) === FRESH_ADDR) {
          freshReads += 1;
          if (dripPaidAtPoll >= 0 && freshReads >= dripPaidAtPoll && !testPerps.has(FRESH_ADDR) && !testSpot.has(FRESH_ADDR)) {
            const target = o.dripToSpot ? testSpot : testPerps;
            target.set(FRESH_ADDR, o.drip ?? 1000);
          }
        }
        return ok({ withdrawable: String(testPerps.get(String(body.user)) ?? 0) });
      }
      if (body.type === 'spotMeta') return ok({ tokens: o.testSpotMetaTokens ?? [{ name: 'USDC', tokenId: TEST_TOKEN, index: 0 }] });
      if (body.type === 'spotClearinghouseState') {
        const have = testSpot.get(String(body.user));
        return ok({ balances: have === undefined ? [] : [{ coin: 'USDC', total: String(have), hold: '0.0' }] });
      }
    }
    throw new Error(`unexpected ${url} ${String(body.type)}`);
  };
  return { fetch, main, testSpot, mainSent, testSent, claims: () => claims };
}

async function run(env: Record<string, string | undefined>, net = fakeNet()) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runActivate({
    env: {
      APP_ENV: 'test',
      HL_TESTNET_FUNDER_KEY: FUNDER,
      HL_ACTIVATIONS_SO_FAR: '0',
      HL_ACTIVATIONS_FILE: emptyActivationsFile,
      ...env,
    },
    fetch: net.fetch,
    clock: () => new Date(NOW),
    sleep: async () => {},
    freshKey: FRESH,
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  });
  return { code, out, err, net, text: [...out, ...err].join('\n') };
}

describe('faucet:activate', () => {
  it('never prints either key', async () => {
    const r = await run({});
    expect(r.text).not.toContain(FUNDER.slice(2));
    expect(r.text).not.toContain(FRESH.slice(2));
  });

  it('refuses a second mainnet action in one run, before anything is sent', async () => {
    const net = fakeNet();
    const once = new MainnetOnce(net.fetch);
    const funder = privateKeyToAccount(FUNDER);
    await once.send(funder, FRESH_ADDR, `USDC:${MAIN_TOKEN}`, '0.01', 1n);
    await expect(once.send(funder, FRESH_ADDR, `USDC:${MAIN_TOKEN}`, '0.01', 2n)).rejects.toThrow(ActivationRefusal);
    expect(net.mainSent).toHaveLength(1);
  });

  it('refuses a mainnet send over the cap, before anything is sent', async () => {
    const net = fakeNet();
    const once = new MainnetOnce(net.fetch);
    await expect(once.send(privateKeyToAccount(FUNDER), FRESH_ADDR, `USDC:${MAIN_TOKEN}`, '0.02', 1n)).rejects.toThrow('above the cap');
    expect(net.mainSent).toHaveLength(0);
  });

  it('enforces the durable committed activation record even when HL_ACTIVATIONS_SO_FAR is 0', async () => {
    const r = await run({ HL_ACTIVATIONS_FILE: undefined, HL_ACTIVATIONS_SO_FAR: '0' });
    expect(r.code).toBe(2);
    expect(r.net.mainSent).toHaveLength(0);
    expect(r.text).toContain('at most 2 ever');
  });
});
