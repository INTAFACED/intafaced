import { expect, it, vi } from 'vitest';
import { withdrawalAssetOf, type VenueIntent } from '@intafaced/venue-contracts';
import { HL_TESTNET, HyperliquidTestnetUserVenue } from '@intafaced/venue-hyperliquid';
import { CIRCLE_DOMAIN_OF } from '@intafaced/venue-hyperliquid/circle-domains';
import { spotSendAction, sendAssetAction } from '@intafaced/venue-hyperliquid/signing';
import { parseAmount } from '../../../shared/money';
import { createVenueActions, type Acting } from '../../trade/venue/send-action';
import { planMemory } from '../../trade/venue/send-memory';
import type { VenueIntent as PageIntent } from '../../trade/venue-api';
import { isOwnWithdrawal, type OwnWithdrawal } from './own-withdrawal';
import { givesMoneyAway } from './owner-action';

const partial = <T>(x: Partial<T>): T => x as T;
const OWNER = `0x${'11'.repeat(20)}`;
const SAFE = `0xAbCd${'22'.repeat(18)}`;
const THIEF = `0x${'99'.repeat(20)}`;
const TEST = { owner: OWNER, venueId: 'hyperliquid-testnet', test: true };
const inJson = (typed: unknown): never =>
  JSON.parse(JSON.stringify(typed, (_, value: unknown) => (typeof value === 'bigint' ? value.toString() : value))) as never;

/** What the exchange's own adapter gives the wallet to sign for it, as it comes to the page. */
async function asked({ asset, amount, destination, route }: OwnWithdrawal) {
  const venue = new HyperliquidTestnetUserVenue({
    appEnv: 'test',
    clock: () => new Date(Date.UTC(2027, 0, 1)),
    fetch: async (_, init) => {
      const { type } = JSON.parse(init.body) as { type: string };
      return { ok: true, status: 200, text: async () => JSON.stringify(type === 'userAbstraction' ? 'unifiedAccount' : {}) };
    },
  });
  const intent: VenueIntent = {
    kind: 'withdraw',
    asset: withdrawalAssetOf({}, asset),
    amount: parseAmount(amount),
    destination,
    withdrawalKey: 'withdraw:TEST:1',
    ...(route ? { route: { chainId: route.chainId, networkFee: parseAmount('0.2'), openingFee: parseAmount('0') } } : {}),
  };
  const account = { venueId: 'hyperliquid-testnet', owner: OWNER, subAccount: null };
  return inJson((await venue.prepare(account, { role: 'owner', address: OWNER }, intent)).typedData) as {
    domain: object;
    message: Record<string, unknown>;
  };
}

const BRIDGE: OwnWithdrawal = { asset: 'USDC-PERP', amount: '12.50', destination: SAFE };
const WAYS: [string, OwnWithdrawal][] = [
  ['over its own bridge', BRIDGE],
  ['over its own bridge, from one balance', { ...BRIDGE, asset: 'USDC' }],
  ...HL_TESTNET.circle.chains.map(({ network, chainId }): [string, OwnWithdrawal] => [`to ${network}`, { ...BRIDGE, route: { chainId } }]),
  ['to a network, from one balance', { ...BRIDGE, asset: 'USDC', route: { chainId: 84_532 } }],
];

// Catches: money that nobody can take out because the page takes the exchange's right words for wrong ones, and money that goes to whomever our own service
// names, in whatever amount, while the page shows something else.
it.each(WAYS)('a withdrawal %s is signed for the amount and the address on the page, and for nothing else', async (_, mine) => {
  const typed = await asked(mine);
  expect(isOwnWithdrawal(typed, mine, TEST)).toBe(true);
  expect(isOwnWithdrawal(await asked({ ...mine, destination: THIEF }), mine, TEST)).toBe(false);
  expect(isOwnWithdrawal(await asked({ ...mine, amount: '12.51' }), mine, TEST)).toBe(false);
  expect(isOwnWithdrawal(typed, mine, { ...TEST, test: false }), 'the real exchange').toBe(false);
  for (const [field, was] of Object.entries(typed.message)) {
    if (field === 'time' || field === 'nonce') continue;
    const other = field === 'gasLimit' ? '9000000' : field === 'data' ? '0x01' : `${String(was)}1`;
    expect(isOwnWithdrawal({ ...typed, message: { ...typed.message, [field]: other } }, mine, TEST), field).toBe(false);
  }
  expect(isOwnWithdrawal({ ...typed, message: { ...typed.message, more: '1' } }, mine, TEST)).toBe(false);
  expect(isOwnWithdrawal({ ...typed, domain: { ...typed.domain, chainId: 0 } }, mine, TEST)).toBe(false);
});

// Catches: the wallet asked to sign what our service sent, without anybody holding it against the review first.
it('the wallet is asked only for the reviewed withdrawal, and for no money that leaves under another name', async () => {
  const sign = vi.fn(async () => ({ status: 'signed' as const, signature: '0xsig' }));
  const press = async (intent: PageIntent, typedData: unknown, key: string) => {
    sign.mockClear();
    const prepared = { venueId: TEST.venueId, nonce: '7', venueClientOrderId: null, typedData, digest: `0x${'cd'.repeat(32)}` };
    const outcome = { definite: true, accepted: true, venueRef: null, order: null, asOf: '2027-01-01T00:00:00.000Z' };
    const acting = partial<Acting>({
      owner: OWNER,
      on: TEST,
      venue: {
        prepare: async () => ({ ok: true, data: { actionKey: key, prepared, reused: false, signed: false, lastOutcome: null } }),
        submit: async () => ({ ok: true, data: { actionKey: key, outcome, readBack: null } }),
        release: async () => ({ ok: true }),
      },
      sign,
      connect: async () => ({ ok: true }),
      session: () => null,
      say: (words: string) => words,
    } as never);
    const actions = createVenueActions(() => acting, planMemory({ holds: () => true, wroteDown: () => true, words: '' }));
    const { kind } = await actions.run(intent, { actionKey: key });
    return [kind, sign.mock.calls.length];
  };
  const mine = { kind: 'withdraw', ...BRIDGE, withdrawalKey: 'withdraw:TEST:1' } as PageIntent;
  expect(await press(mine, await asked(BRIDGE), 'withdraw:TEST:1')).toEqual(['outcome', 1]);
  expect(await press(mine, await asked({ ...BRIDGE, destination: THIEF }), 'withdraw:TEST:1')).toEqual(['refused', 0]);
  expect(await press(mine, await asked({ ...BRIDGE, amount: '12.51' }), 'withdraw:TEST:1')).toEqual(['refused', 0]);
  const other: PageIntent = { kind: 'set_referrer', code: 'TEST' };
  const gift = inJson(spotSendAction(THIEF, `USDC:0x${'0'.repeat(32)}`, '1', 1n).typedData);
  expect(await press(other, gift, 'referrer:TEST:1')).toEqual(['refused', 0]);
});

it('the way it goes is the reviewed one: another network, the bridge instead of it, or the other balance is not signed', async () => {
  const base = { ...BRIDGE, route: { chainId: 84_532 } };
  for (const other of [BRIDGE, { ...base, route: { chainId: 421_614 } }, { ...base, asset: 'USDC' }, { ...base, route: { chainId: 5 } }]) {
    expect(isOwnWithdrawal(await asked(base), other, TEST)).toBe(false);
  }
  for (const { chainId, domain } of HL_TESTNET.circle.chains) expect(CIRCLE_DOMAIN_OF[chainId]).toBe(domain);
});

it('our own stand-in for an exchange is held to the same', () => {
  const order = { kind: 'withdraw', asset: 'USDC', amount: '12.5', destination: OWNER, withdrawalKey: 'TEST' };
  const typed = (payload: object, message: object = {}) => ({
    domain: { name: 'INTAFACED Practice', version: '1', chainId: 84_532 },
    types: {
      Action: ['venue', 'owner', 'subAccount', 'signer', 'signerRole', 'kind', 'payload', 'nonce'].map((name) => ({
        name,
        type: 'string',
      })),
    },
    primaryType: 'Action',
    message: {
      venue: 'practice',
      owner: OWNER,
      subAccount: '',
      signer: OWNER,
      signerRole: 'owner',
      kind: 'withdraw',
      payload: JSON.stringify(payload),
      nonce: '1',
      ...message,
    },
  });
  const mine = { asset: 'USDC', amount: '12.50', destination: OWNER },
    on = { owner: OWNER, venueId: 'practice', test: true };
  expect(isOwnWithdrawal(typed(order), mine, on)).toBe(true);
  expect(isOwnWithdrawal(typed(order), mine, { ...on, test: false })).toBe(false);
  for (const wrong of [{ amount: '12.51' }, { destination: THIEF }, { asset: 'BTC' }, { kind: 'usd_send' }, { route: { chainId: 1 } }])
    expect(isOwnWithdrawal(typed({ ...order, ...wrong }), mine, on)).toBe(false);
  for (const wrong of [{ owner: THIEF }, { signer: THIEF }, { venue: 'another' }, { kind: 'usd_send' }, { subAccount: THIEF }])
    expect(isOwnWithdrawal(typed(order, wrong), mine, on)).toBe(false);
});

// Catches: somebody who changes their leverage and signs a withdrawal to a stranger, or a permission for their coins.
it('what gives money away is told from what doesn’t, for everything that was no withdrawal', async () => {
  const to = (destination: string) =>
    inJson(
      sendAssetAction({ destination, sourceDex: '', destinationDex: 'x', token: 'USDC', amount: '1', fromSubAccount: '' }, 1n).typedData,
    );
  expect(givesMoneyAway(await asked(BRIDGE), OWNER)).toBe(true);
  expect(givesMoneyAway(await asked({ ...BRIDGE, route: { chainId: 84_532 } }), OWNER)).toBe(true);
  expect(givesMoneyAway(inJson(spotSendAction(THIEF, `USDC:0x${'0'.repeat(32)}`, '1', 1n).typedData), OWNER)).toBe(true);
  expect(givesMoneyAway(to(THIEF), OWNER)).toBe(true);
  expect(givesMoneyAway(to(OWNER), OWNER), 'between their own two places').toBe(false);
  const permit = { domain: { name: 'USD Coin' }, types: {}, primaryType: 'Permit', message: { spender: THIEF } };
  expect(givesMoneyAway(permit, OWNER)).toBe(true);
  expect(givesMoneyAway({ domain: { name: 'Exchange' }, types: {}, primaryType: 'Agent', message: {} }, OWNER)).toBe(false);
});
