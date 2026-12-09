import { describe, expect, it } from 'vitest';
import { keccak256, toHex, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { type FetchLike } from '../src/index.js';
import { runSend } from './testnet-send.js';

const NOW = Date.UTC(2026, 10, 23, 0, 0, 0);
/** A TEST key derived from a label. Never a real key. */
const FUNDER: Hex = keccak256(toHex('intafaced TEST hl send funder'));
const FUNDER_ADDR = privateKeyToAccount(FUNDER).address.toLowerCase();
const TO = '0xdeafb9ffaf6dc6dafe1c8d954741475a93dc5040';
const TOKEN_ID = '0xeb62eee3685fc4c43992febcd9e75443';

const OK = { status: 'ok', response: { type: 'default' } };

/** `exchangeAnswer` is the venue's answer to every transfer, or one per action type (unlisted types answer ok). */
function fakeNet(spot: Map<string, number>, exchangeAnswer: unknown = OK, mode: string = 'unifiedAccount') {
  const sent: Record<string, unknown>[] = [];
  const perps = new Map<string, number>();
  const fetch: FetchLike = async (url, init) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    const ok = (v: unknown) => ({ ok: true, status: 200, text: async () => JSON.stringify(v) });
    if (url.endsWith('/exchange')) {
      const action = body.action as Record<string, string>;
      sent.push(body);
      const byType = exchangeAnswer as Record<string, unknown>;
      const answer = 'status' in byType ? exchangeAnswer : (byType[action.type!] ?? OK);
      if ((answer as { status?: string }).status === 'ok') {
        // A unified destination has one balance (read here as spot). In the default mode, '' names the perps balance
        // (sendAsset) and usdSend moves perps USDC; the rest land in spot.
        const toPerps = mode === 'default' && (action.type === 'usdSend' || (action.type === 'sendAsset' && action.destinationDex === ''));
        const book = toPerps ? perps : spot;
        book.set(action.destination!, (book.get(action.destination!) ?? 0) + Number(action.amount));
        spot.set(FUNDER_ADDR, (spot.get(FUNDER_ADDR) ?? 0) - Number(action.amount));
      }
      return ok(answer);
    }
    if (body.type === 'userAbstraction') return ok(mode);
    if (body.type === 'clearinghouseState') return ok({ withdrawable: String(perps.get(String(body.user)) ?? 0) });
    if (body.type === 'spotMeta') return ok({ tokens: [{ name: 'USDC', tokenId: TOKEN_ID, index: 0 }] });
    if (body.type === 'spotClearinghouseState') {
      const have = spot.get(String(body.user));
      return ok({ balances: have === undefined ? [] : [{ coin: 'USDC', token: 0, total: String(have), hold: '0.0' }] });
    }
    throw new Error(`unexpected ${String(body.type)}`);
  };
  return { fetch, sent, perps };
}

async function run(env: Record<string, string | undefined>, net = fakeNet(new Map([[FUNDER_ADDR, 999]]))) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runSend({
    env: { APP_ENV: 'test', HL_TESTNET_FUNDER_KEY: FUNDER, HL_SEND_TO: TO, HL_SEND_AMOUNT: '500', ...env },
    fetch: net.fetch,
    clock: () => new Date(NOW),
    sleep: async () => {},
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  });
  return { code, out, err, sent: net.sent, text: [...out, ...err].join('\n') };
}

describe('testnet:send', () => {
  it.each([
    ['no key', { HL_TESTNET_FUNDER_KEY: undefined }, 'HL_TESTNET_FUNDER_KEY is not set'],
    ['a bad key', { HL_TESTNET_FUNDER_KEY: '0x1234' }, 'not a 32-byte hex key'],
    ['a bad address', { HL_SEND_TO: '0xabc' }, 'HL_SEND_TO must be a 0x address'],
    ['the funder itself', { HL_SEND_TO: FUNDER_ADDR }, "the funder's own address"],
    ['zero', { HL_SEND_AMOUNT: '0' }, 'positive USDC amount'],
    ['three decimals', { HL_SEND_AMOUNT: '1.001' }, 'at most 2 decimals'],
    ['mainnet', { HL_API_URL: 'https://api.hyperliquid.xyz' }, 'refused'],
    ['APP_ENV production', { APP_ENV: 'production' }, 'refused'],
  ])('refuses %s with exit 2 and sends nothing', async (_label, env, words) => {
    const r = await run(env);
    expect(r.code).toBe(2);
    expect(r.sent).toHaveLength(0);
    expect(r.text).toContain(words);
    expect(r.text).not.toContain(FUNDER.slice(2));
  });

  it('counts a send the venue accepted as delivered even if the recipient free balance moved during read-back', async () => {
    const spot = new Map([[FUNDER_ADDR, 999]]);
    const base = fakeNet(spot);
    const fetch: FetchLike = async (url, init) => {
      const res = await base.fetch(url, init);
      // Recipient immediately locks or moves the received funds right after the venue accepts the send.
      if (url.endsWith('/exchange')) spot.set(TO, 0);
      return res;
    };
    const r = await run({ HL_SEND_AMOUNT: '25' }, { ...base, fetch });
    expect(r.code).toBe(0);
    expect(r.sent).toHaveLength(1);
  });
});
