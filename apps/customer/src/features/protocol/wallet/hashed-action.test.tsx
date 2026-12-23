// @vitest-environment happy-dom
// The actions Hyperliquid has the owner sign as a hash, in a domain that names chain 1337. The app signs one only when the
// hash is of exactly the action the person reads, and leaves every other signature for another network refused.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { subAccountTransferAssetOf } from '@intafaced/venue-contracts';
import { HL_TESTNET_WALLET_CHAIN_ID, HyperliquidTestnetUserVenue } from '@intafaced/venue-hyperliquid';
import { parseAmount } from '../../../shared/money';
import { withDomainTypes } from '../venue-wallet/venue-account-api';
import { runSignRequest, type Eip1193Provider, type SignRequest, type SignResult, type TypedDataDocument } from './eip1193';
import type { HashedAction } from './hashed-action';
import { useWallet, WalletProvider, type WalletApi } from './WalletProvider';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const OWNER = '0x1111111111111111111111111111111111111111';
const SUB = '0x1d9470d4b963f552e6f671a81619d395877bf409';
const OTHER_SUB = '0x2222222222222222222222222222222222222222';
const NAME = 'assistant-3fa9c2';

const asked: string[] = [];
let walletChain = HL_TESTNET_WALLET_CHAIN_ID;
const provider: Eip1193Provider = {
  request: async ({ method, params }) => {
    if (method === 'eth_requestAccounts' || method === 'eth_accounts') return [OWNER];
    if (method === 'eth_chainId') return `0x${walletChain.toString(16)}`;
    if (method === 'eth_signTypedData_v4') {
      asked.push((params as string[])[1]!);
      return '0xsigned';
    }
    throw new Error(`unexpected ${method}`);
  },
  on: () => undefined,
  removeListener: () => undefined,
};

/** What the server sends for the wallet to sign, made by the real adapter: neither action reads the exchange first. */
const venue = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch: async () => Promise.reject(new Error('no read is needed')) });
async function prepared(intent: Parameters<HyperliquidTestnetUserVenue['prepare']>[2]) {
  const made = await venue.prepare({ venueId: venue.venue.id, owner: OWNER, subAccount: null }, { role: 'owner', address: OWNER }, intent);
  const typedData = withDomainTypes(JSON.parse(JSON.stringify(made.typedData))) as TypedDataDocument;
  return { typedData, nonce: made.nonce };
}
const opening = (name = NAME) => prepared({ kind: 'create_sub_account', name, subAccountKey: 'agent:account:test:create' });
const move = (direction: 'into_sub_account' | 'out_of_sub_account', usdc: string) =>
  prepared({
    kind: 'sub_account_transfer',
    subAccount: SUB,
    direction,
    asset: subAccountTransferAssetOf(venue.venue, 'USDC'),
    amount: parseAmount(usdc),
    moveKey: 'agent:move:test',
  });

const sign = (typedData: TypedDataDocument, hashed?: HashedAction) =>
  runSignRequest(provider, OWNER, { kind: 'typedData', typedData, ...(hashed ? { hashed } : {}) }, undefined, HL_TESTNET_WALLET_CHAIN_ID);
const NOT_THIS = { status: 'failed', reason: 'invalid_request' };
const OTHER_NETWORK = { status: 'failed', reason: 'chain_mismatch' };

beforeEach(() => {
  asked.length = 0;
  walletChain = HL_TESTNET_WALLET_CHAIN_ID;
});

describe('a signature the exchange takes as a hash', () => {
  it('signs the opening of a sub-account, for exactly the name the person reads', async () => {
    const { typedData, nonce } = await opening();
    expect(typedData).toMatchObject({ primaryType: 'Agent', domain: { name: 'Exchange', chainId: 1337 } });
    expect(await sign(typedData, { kind: 'open_sub_account', name: NAME, nonce })).toEqual({ status: 'signed', signature: '0xsigned' });
    expect(asked.map((text) => JSON.parse(text))).toEqual([typedData]);
  });

  it.each([
    ['into_sub_account', 'in', '25', '25.00'],
    ['out_of_sub_account', 'out', '0.000001', '0.000001000'],
    ['into_sub_account', 'in', '123456789.123456', '123456789.123456'],
  ] as const)('signs a move %s of exactly the amount the person reads', async (direction, way, amount, usdc) => {
    const { typedData, nonce } = await move(direction, amount);
    const action = { kind: 'move_sub_account', direction: way, subAccount: SUB, usdc, nonce } as const;
    expect(await sign(typedData, action)).toEqual({ status: 'signed', signature: '0xsigned' });
  });

  it('refuses it when the hash is of anything else than what the person reads', async () => {
    const open = await opening();
    const { typedData, nonce } = open;
    const named = { kind: 'open_sub_account', name: NAME, nonce } as const;
    const into = await move('into_sub_account', '25');
    const moved = { kind: 'move_sub_account', direction: 'in', subAccount: SUB, usdc: '25', nonce: into.nonce } as const;
    const message = typedData.message as { source: string; connectionId: string };
    const cases: [string, TypedDataDocument, HashedAction][] = [
      ['another name', typedData, { ...named, name: 'assistant-3fa9c3' }],
      ['another nonce', typedData, { ...named, nonce: String(BigInt(nonce) + 1n) }],
      ['no nonce', typedData, { ...named, nonce: '' }],
      ['a move called an opening', into.typedData, { ...named, nonce: into.nonce }],
      ['an opening called a move', typedData, { ...moved, nonce }],
      ['another amount', into.typedData, { ...moved, usdc: '2.5' }],
      ['an amount finer than the exchange counts', into.typedData, { ...moved, usdc: '25.0000001' }],
      ['another sub-account', into.typedData, { ...moved, subAccount: OTHER_SUB }],
      ['the other direction', into.typedData, { ...moved, direction: 'out' }],
      ['the live network', { ...typedData, message: { ...message, source: 'a' } }, named],
      ['another hash', { ...typedData, message: { ...message, connectionId: `0x${'0'.repeat(64)}` } }, named],
      ['another chain', { ...typedData, domain: { ...typedData.domain, chainId: 1 } }, named],
      ['another contract', { ...typedData, domain: { ...typedData.domain, verifyingContract: OWNER } }, named],
      ['another version', { ...typedData, domain: { ...typedData.domain, version: '2' } }, named],
      ['another field order', { ...typedData, types: { ...typedData.types, Agent: [...typedData.types.Agent!].reverse() } }, named],
      ['one more type', { ...typedData, types: { ...typedData.types, Extra: [] } }, named],
    ];
    for (const [what, document, action] of cases) expect(await sign(document, action), what).toMatchObject(NOT_THIS);
    expect(asked).toEqual([]);
  });

  it('refuses the same hash when nobody says what it is, and any other signature for another network even when somebody does', async () => {
    const { typedData, nonce } = await opening();
    const named = { kind: 'open_sub_account', name: NAME, nonce } as const;
    expect(await sign(typedData)).toMatchObject(OTHER_NETWORK);
    const permit: TypedDataDocument = {
      domain: { name: 'Exchange', chainId: 1337 },
      types: {
        EIP712Domain: [
          { name: 'name', type: 'string' },
          { name: 'chainId', type: 'uint256' },
        ],
        Permit: [{ name: 'spender', type: 'address' }],
      },
      primaryType: 'Permit',
      message: { spender: OTHER_SUB },
    };
    expect(await sign(permit, named)).toMatchObject(OTHER_NETWORK);
    expect(await sign({ ...typedData, domain: { ...typedData.domain, name: 'Other' } }, named)).toMatchObject(OTHER_NETWORK);
    walletChain = 1;
    expect(await sign(typedData, named)).toMatchObject(OTHER_NETWORK);
    expect(asked).toEqual([]);
  });
});

describe('the sheet the person reads before it is signed', () => {
  let api: WalletApi;
  let unmount = () => undefined as void;
  function Probe() {
    api = useWallet();
    return null;
  }
  beforeEach(async () => {
    sessionStorage.clear();
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    const root = createRoot(host);
    unmount = () => act(() => root.unmount());
    await act(async () =>
      root.render(
        <WalletProvider discovery={false} chainId={HL_TESTNET_WALLET_CHAIN_ID}>
          <Probe />
        </WalletProvider>,
      ),
    );
    await act(async () => api.connect({ info: { uuid: 'u1', name: 'TEST Wallet', icon: '', rdns: 'test.wallet' }, provider }));
  });
  afterEach(() => unmount());

  const sheet = () => document.querySelector('[data-sheet-payload]')?.closest('dialog, [role=dialog]')?.textContent ?? null;
  async function ask(request: SignRequest) {
    let answer: Promise<SignResult>;
    act(() => {
      answer = api.sign(request);
    });
    await vi.waitFor(async () => {
      await act(async () => undefined);
      expect(sheet()).not.toBeNull();
    });
    return async () => {
      await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Continue in wallet')?.click());
      return answer;
    };
  }

  it('names the sub-account it opens, or the amount and the sub-account of a move, and signs after Continue', async () => {
    const open = await opening();
    const first = await ask({
      kind: 'typedData',
      typedData: open.typedData,
      hashed: { kind: 'open_sub_account', name: NAME, nonce: open.nonce },
    });
    expect(sheet()).toContain(`Opens a sub-account named${NAME}`);
    expect(asked).toEqual([]);
    expect(await first()).toEqual({ status: 'signed', signature: '0xsigned' });

    const into = await move('into_sub_account', '25');
    const hashed = { kind: 'move_sub_account', direction: 'in', subAccount: SUB, usdc: '25.00', nonce: into.nonce } as const;
    await ask({ kind: 'typedData', typedData: into.typedData, hashed });
    expect(sheet()).toContain('Amount25.00 USDC');
    expect(sheet()).toContain(`From your main account into the sub-account${SUB}`);
  });

  it('never opens for a hash of something else', async () => {
    const { typedData, nonce } = await opening('someone-else');
    const hashed = { kind: 'open_sub_account', name: NAME, nonce } as const;
    const answer = await act(async () => api.sign({ kind: 'typedData', typedData, hashed }));
    expect(answer).toMatchObject({ status: 'failed', message: expect.stringContaining('not for the action shown') });
    expect(sheet()).toBeNull();
    expect(asked).toEqual([]);
  });
});
