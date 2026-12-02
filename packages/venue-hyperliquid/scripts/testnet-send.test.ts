import { describe, expect, it } from 'vitest';
import { keccak256, toHex, type Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { recoverTypedDataSigner, spotSendAction, type FetchLike } from '../src/index.js';
import { runSend } from './testnet-send.js';

const NOW = Date.UTC(2026, 10, 23, 0, 0, 0);
/** A TEST key derived from a label. Never a real key. */
const FUNDER: Hex = keccak256(toHex('intafaced TEST hl send funder'));
const FUNDER_ADDR = privateKeyToAccount(FUNDER).address.toLowerCase();
const TO = '0xdeafb9ffaf6dc6dafe1c8d954741475a93dc5040';
const TOKEN_ID = '0xeb62eee3685fc4c43992febcd9e75443';

const OK = { status: 'ok', response: { type: 'default' } };
const UNIFIED = { status: 'err', response: 'Action disabled when unified account is active' };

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
  it('sends a capped amount of spot USDC, signed by the funder, and sees it land', async () => {
    const r = await run({});
    expect(r.code).toBe(0);
    expect(r.sent).toHaveLength(1);
    const body = r.sent[0] as { action: Record<string, unknown>; nonce: number; signature: { r: string; s: string; v: number } };
    expect(body.action).toMatchObject({
      type: 'spotSend',
      destination: TO,
      token: `USDC:${TOKEN_ID}`,
      amount: '500',
      hyperliquidChain: 'Testnet',
    });
    const { typedData } = spotSendAction(TO, `USDC:${TOKEN_ID}`, '500', BigInt(body.nonce));
    const joined = `${body.signature.r}${body.signature.s.slice(2)}${body.signature.v.toString(16)}`;
    expect(await recoverTypedDataSigner(typedData, joined)).toBe(FUNDER_ADDR);
    expect(r.text).toContain('after: funder 499 spot USDC free, destination 500');
  });

  it('takes the key as MetaMask exports it, 64 hex characters with no 0x, and signs as that account', async () => {
    const r = await run({ HL_TESTNET_FUNDER_KEY: `${FUNDER.slice(2)}\n` });
    expect(r.code).toBe(0);
    expect(r.sent).toHaveLength(1);
    const body = r.sent[0] as { nonce: number; signature: { r: string; s: string; v: number } };
    const { typedData } = spotSendAction(TO, `USDC:${TOKEN_ID}`, '500', BigInt(body.nonce));
    const joined = `${body.signature.r}${body.signature.s.slice(2)}${body.signature.v.toString(16)}`;
    expect(await recoverTypedDataSigner(typedData, joined)).toBe(FUNDER_ADDR);
  });

  it('never prints the key', async () => {
    const r = await run({});
    expect(r.text).not.toContain(FUNDER.slice(2));
  });

  it('refuses above the cap, before anything is sent', async () => {
    const r = await run({ HL_SEND_AMOUNT: '500.01' });
    expect(r.code).toBe(2);
    expect(r.sent).toHaveLength(0);
    expect(r.text).toContain('above the cap of 500');
  });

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

  it('refuses when the funder holds less than the amount', async () => {
    const r = await run({ HL_SEND_AMOUNT: '100' }, fakeNet(new Map([[FUNDER_ADDR, 50]])));
    expect(r.code).toBe(1);
    expect(r.sent).toHaveLength(0);
    expect(r.text).toContain('less than 100');
  });

  it("fails on the venue's refusal, in its words", async () => {
    const r = await run({}, fakeNet(new Map([[FUNDER_ADDR, 999]]), { status: 'err', response: 'Insufficient balance' }));
    expect(r.code).toBe(1);
    expect(r.text).toContain('refused by the venue: Insufficient balance');
  });
  it('falls back to usdSend when a unified account refuses spotSend, and sees it land', async () => {
    const r = await run({}, fakeNet(new Map([[FUNDER_ADDR, 999]]), { spotSend: UNIFIED }));
    expect(r.code).toBe(0);
    expect(r.sent.map((b) => (b.action as { type: string }).type)).toEqual(['spotSend', 'usdSend']);
    expect(r.text).toContain('destination 500');
  });

  it('falls back to sendAsset spot to spot when usdSend is refused for the account mode too', async () => {
    const r = await run({}, fakeNet(new Map([[FUNDER_ADDR, 999]]), { spotSend: UNIFIED, usdSend: UNIFIED }));
    expect(r.code).toBe(0);
    const last = r.sent.at(-1) as { action: Record<string, unknown> };
    expect(last.action).toMatchObject({
      type: 'sendAsset',
      sourceDex: 'spot',
      destinationDex: 'spot',
      token: `USDC:${TOKEN_ID}`,
      amount: '500',
    });
  });

  it('stops after a refusal that is not about the account mode, trying nothing else', async () => {
    const r = await run({}, fakeNet(new Map([[FUNDER_ADDR, 999]]), { spotSend: { status: 'err', response: 'Insufficient balance' } }));
    expect(r.code).toBe(1);
    expect(r.sent).toHaveLength(1);
  });

  it('exits 1 when every form is refused for the account mode', async () => {
    const r = await run({}, fakeNet(new Map([[FUNDER_ADDR, 999]]), { spotSend: UNIFIED, usdSend: UNIFIED, sendAsset: UNIFIED }));
    expect(r.code).toBe(1);
    expect(r.sent).toHaveLength(3);
  });
  it("sends to a default-mode destination's perps balance, never to spot, and sees it land there", async () => {
    const net = fakeNet(new Map([[FUNDER_ADDR, 999]]), { usdSend: UNIFIED }, 'default');
    const r = await run({ HL_SEND_AMOUNT: '110' }, net);
    expect(r.code).toBe(0);
    // spotSend is never tried: it would land in spot, which margins nothing in this mode.
    expect(r.sent.map((b) => (b.action as { type: string }).type)).toEqual(['usdSend', 'sendAsset']);
    expect((r.sent[1] as { action: Record<string, unknown> }).action).toMatchObject({
      sourceDex: 'spot',
      destinationDex: '',
      destination: TO,
      amount: '110',
    });
    expect(net.perps.get(TO)).toBe(110);
    expect(r.text).toContain('after: funder 889 spot USDC free, destination 110 perps');
  });

  it('sends to a unified destination in spot, where its one balance margins orders', async () => {
    const net = fakeNet(new Map([[FUNDER_ADDR, 999]]), { spotSend: UNIFIED, usdSend: UNIFIED });
    const r = await run({ HL_SEND_AMOUNT: '100' }, net);
    expect(r.code).toBe(0);
    expect((r.sent.at(-1) as { action: Record<string, unknown> }).action).toMatchObject({ type: 'sendAsset', destinationDex: 'spot' });
    expect(r.text).toContain('destination 100 spot');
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
