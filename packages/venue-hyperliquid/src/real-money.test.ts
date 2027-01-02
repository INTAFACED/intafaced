import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { parseAmount as a } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  withdrawalAssetOf,
  venueClientOrderId,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenueAccount,
  type VenueIntent,
  type VenueSigner,
} from '@intafaced/venue-contracts';
import { RealMoneyLock, releaseText, TallyFile } from '@intafaced/real-money-lock';
import { answerUserVenue } from './http-server.js';
import { HL_TESTNET, type HlMainnet } from './network.js';
import { HL_MAINNET_SIGNING, typedDataDigest, type HlTypedData, type L1TypedData } from './signing.js';
import { HyperliquidUserVenue, InMemoryNonceSource, PERP_COLLATERAL_ASSET, type FetchLike } from './venue.js';

const made = (name: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST real money ${name}`)));
const [one, other, ownerKey, strangerKey] = [made('founder one'), made('founder other'), made('owner'), made('stranger')];
const OWNER = ownerKey.address.toLowerCase();
const NOW = Date.UTC(2027, 0, 10, 12);
const COMMIT = 'a'.repeat(40);
/** The signing words of the real network, and no address of it: this leads nowhere. */
const REAL: HlMainnet = {
  ...HL_TESTNET,
  signing: HL_MAINNET_SIGNING,
  venueId: 'hyperliquid',
  proofLevel: 'live',
  apiUrl: 'https://exchange.invalid',
  walletChainId: 42_161,
};
const account: UserVenueAccount = { venueId: REAL.venueId, owner: OWNER, subAccount: null };
const USDC = withdrawalAssetOf({}, PERP_COLLATERAL_ASSET);
const signer: VenueSigner = { role: 'owner', address: OWNER };

type Answer = object | 'lost';
async function real({
  endsAt = '2027-01-11T12:00:00Z',
  accounts = [OWNER],
  appEnv = 'prod',
  allows = ['trade'] as ('trade' | 'send')[],
} = {}) {
  const text = releaseText({
    commit: COMMIT,
    network: 'mainnet',
    allows,
    accounts,
    largest: a('100'),
    largestPerDay: a('150'),
    endsAt: new Date(endsAt),
  });
  const file = JSON.stringify({ text, signatures: [await one.signMessage({ message: text }), await other.signMessage({ message: text })] });
  const world = {
    now: NOW,
    file: file as string | null,
    answers: [] as Answer[],
    sent: [] as { action: Record<string, unknown> }[],
    mid: '2000',
  };
  const info: Record<string, unknown> = {
    meta: { universe: [{ name: 'ETH', szDecimals: 4, maxLeverage: 25 }] },
    spotMeta: {
      tokens: [
        { name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0 },
        { name: 'PURR', szDecimals: 0, weiDecimals: 5, index: 1 },
      ],
      universe: [{ name: 'PURR/USDC', tokens: [1, 0], index: 0 }],
    },
    orderStatus: { status: 'unknownOid' },
    predictedFundings: [],
    extraAgents: [],
  };
  const fetch: FetchLike = async (url, init) => {
    const body = JSON.parse(init.body) as { type: string; action: Record<string, unknown> };
    if (url === `${REAL.apiUrl}/info`) {
      const answer = body.type === 'allMids' ? { ETH: world.mid } : info[body.type];
      return { ok: answer !== undefined, status: answer === undefined ? 400 : 200, text: async () => JSON.stringify(answer ?? null) };
    }
    expect(url).toBe(`${REAL.apiUrl}/exchange`);
    world.sent.push(body);
    const answer = world.answers.shift() ?? { status: 'ok', response: { type: 'default' } };
    if (answer === 'lost') throw new TypeError('fetch failed: socket hang up');
    return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
  };
  const lock = await RealMoneyLock.open({
    tally: new TallyFile(':memory:'),
    env: { APP_ENV: 'prod', REAL_MONEY_RELEASE_FILE: '/release.json', REAL_MONEY_FOUNDERS: `${one.address},${other.address}` },
    clock: () => new Date(world.now),
    builtFrom: () => COMMIT,
    readRelease: () => world.file,
    evenIfEnded: true,
  });
  const venue = new HyperliquidUserVenue(
    {
      appEnv,
      fetch,
      clock: () => new Date(world.now),
      walletChainId: REAL.walletChainId,
      readBackGapMs: 0,
      nonceSource: new InMemoryNonceSource(),
    },
    { network: REAL, lock },
  );
  const send = async (prepared: PreparedVenueAction, key = ownerKey) => {
    const typed = prepared.typedData as HlTypedData;
    const signature =
      typed.primaryType === 'Agent' ? await key.signTypedData(typed as L1TypedData) : await key.sign({ hash: typedDataDigest(typed) });
    return await venue.submit(prepared, { digest: prepared.digest, signature, signedBy: key.address.toLowerCase() });
  };
  const go = async (intent: VenueIntent) => await send(await venue.prepare(account, signer, intent));
  return { venue, lock, world, send, go, prepare: (intent: VenueIntent) => venue.prepare(account, signer, intent) };
}

/** 0.02 at 2000 is 40 dollars. */
const order = (key: string, extra: Partial<PlaceUserOrderIntent> = {}): PlaceUserOrderIntent => ({
  kind: 'place_order',
  symbol: 'ETH-PERP',
  side: 'buy',
  type: 'limit',
  amount: a('0.02'),
  price: a('2000'),
  timeInForce: 'GTC',
  reduceOnly: false,
  clientOrderKey: key,
  builderFee: null,
  ...extra,
});
const locked = async (work: Promise<unknown>): Promise<string> => {
  const error = await work.then(
    () => null,
    (e: unknown) => e,
  );
  if (!(error instanceof VenueRefusalError)) throw error ?? new Error('let through');
  expect(error.refusal.code).toBe('real_money_locked');
  return error.refusal.detail;
};
const refusedBy = (text: string) => ({ status: 'err', response: text });
const resting = (oid: number) => ({ resting: { oid } });
const answered = (...statuses: unknown[]) => ({ status: 'ok', response: { type: 'order', data: { statuses } } });

describe('the real exchange, behind the lock', () => {
  it('is never there without the lock, or anywhere but in prod', async () => {
    expect(() => new HyperliquidUserVenue({ appEnv: 'prod' }, { network: REAL } as never)).toThrow(/never opened without the lock/);
    for (const appEnv of ['dev', 'test', 'staging', 'production', ''])
      expect(await locked(real({ appEnv }))).toMatch(/outside APP_ENV prod/);
    const { lock } = await real();
    expect(() => new HyperliquidUserVenue({ appEnv: 'prod', betaPosture: 'test-networks' }, { network: REAL, lock })).toThrow(/real money/);
    expect(() => new HyperliquidUserVenue({ appEnv: 'prod' }, { network: HL_TESTNET })).toThrow(/TEST venue/);
  });

  it('signs for the real network, at the real host', async () => {
    const { go, world, prepare } = await real();
    const typed = (await prepare(order('order:real:words'))).typedData as L1TypedData;
    expect(typed.message.source).toBe('a');
    await go({
      kind: 'withdraw',
      asset: USDC,
      amount: a('5'),
      destination: OWNER,
      withdrawalKey: 'withdraw:real:1',
    });
    expect(world.sent[0]?.action).toMatchObject({ type: 'withdraw3', hyperliquidChain: 'Mainnet', signatureChainId: '0xa4b1' });
  });

  it('an order above the largest, for another account, or beyond the day goes nowhere', async () => {
    const { go, world } = await real();
    expect(await locked(go(order('order:real:big', { amount: a('0.0501') })))).toMatch(/largest single amount/);
    for (const n of [1, 2, 3]) {
      world.answers.push(answered(resting(n)));
      await go(order(`order:real:${n}`));
    }
    expect(await locked(go(order('order:real:4')))).toMatch(/largest total/);
    expect(world.sent).toHaveLength(3);
    world.now += 24 * 60 * 60 * 1000 - 1;
    expect(await locked(go(order('order:real:5')))).toMatch(/largest total|has ended/);

    const stranger = await real({ accounts: [strangerKey.address.toLowerCase()] });
    expect(await locked(stranger.go(order('order:real:1')))).toMatch(/does not name this account/);
  });

  it('a sale is worth what the market stands at, not its low limit', async () => {
    const { go, world } = await real();
    world.mid = '9000';
    expect(await locked(go(order('order:real:sell', { side: 'sell', price: a('1') })))).toMatch(/largest single amount/);
    world.mid = 'nobody knows';
    await expect(go(order('order:real:sell', { side: 'sell', price: a('1') }))).rejects.toThrow();
    expect(world.sent).toHaveLength(0);
  });

  it('a lost answer stays counted, a definite no is given back, and the same order counts once', async () => {
    const { prepare, send, go, world } = await real();
    world.answers.push('lost', refusedBy('Invalid nonce: duplicate nonce 1'));
    const lost = await prepare(order('order:real:lost'));
    expect(await send(lost)).toEqual({ definite: false, reason: 'connection_lost' });
    expect(await send(lost)).toEqual({ definite: false, reason: 'already_submitted' });
    for (const n of [1, 2, 3, 4]) {
      world.answers.push(refusedBy('Insufficient margin to place order.'));
      expect(await go(order(`order:real:no:${n}`))).toMatchObject({ definite: true, accepted: false });
    }
    world.answers.push(answered(resting(1)), answered(resting(2)));
    await go(order('order:real:1'));
    await go(order('order:real:2'));
    expect(await locked(go(order('order:real:3')))).toMatch(/120\S* of 150/);
  });

  // Catches: a program that asks the lock about its order and hears "never", so that it sends it again.
  it('says over the wire whether an order went out, also when its answer got lost or the release is gone', async () => {
    const { venue, lock, world, go } = await real();
    const ask = async (key: string) => {
      const path = `/real-money/${venueClientOrderId(REAL.venueId, key)}`;
      const info = { chainId: 1, deposit: null, lock };
      return (await answerUserVenue(venue, info, { method: 'GET', path, rawBody: '' }))[1];
    };
    expect(await ask('order:a')).toMatchObject({ refused: null, counted: false });
    world.answers.push('lost');
    await go(order('order:a'));
    expect(await ask('order:a')).toMatchObject({ refused: null, counted: true });
    expect(await ask('order:b')).toMatchObject({ refused: null, counted: false });
    world.file = null;
    expect(await ask('order:a')).toEqual({ real: true, refused: 'refused: there is no release', counted: true });
  });

  it('never says "refused" about an order that may be on its way', async () => {
    const { prepare, send, world } = await real();
    world.answers.push('lost');
    const lost = await prepare(order('order:real:lost'));
    await send(lost);
    world.file = null;
    expect(await send(lost)).toEqual({ definite: false, reason: 'already_submitted' });
    const fresh = { ...lost, intent: order('order:real:never') };
    await expect(send(fresh)).rejects.toThrow(/does not match its own digest/);
    expect(world.sent).toHaveLength(1);
  });

  it('two at once can not both take the last room', async () => {
    const { prepare, send, world } = await real();
    const orders = await Promise.all([1, 2, 3, 4, 5, 6].map((n) => prepare(order(`order:real:at-once:${n}`))));
    world.answers.push(...orders.map((_, n) => answered(resting(n + 1))));
    const done = await Promise.allSettled(orders.map((prepared) => send(prepared)));
    expect(done.filter((d) => d.status === 'fulfilled')).toHaveLength(3);
    expect(world.sent).toHaveLength(3);
  });

  // Catches: an order that goes out a second time under its old name, and beside a day that is full.
  it('one name stands for one signature, until the exchange has refused it', async () => {
    const { go, prepare, send, world } = await real();
    const again = order('order:real:again', { type: 'market', timeInForce: 'IOC' });
    const [first, second] = [await prepare(again), await prepare(again)];
    world.answers.push('lost');
    await send(first);
    expect(await send(second)).toEqual({ definite: false, reason: 'already_submitted' });
    expect(world.sent, 'the second one never left').toHaveLength(1);
    expect(await locked(go(again))).toMatch(/another amount, account or signature/);
    world.answers.push(refusedBy('Order could not immediately match against any resting orders.'));
    await send(first);
    expect(world.sent, 'the same signature may go again').toHaveLength(2);

    const refused = order('order:real:refused');
    const once = await prepare(refused);
    const then = await prepare(refused);
    world.answers.push(refusedBy('Insufficient margin to place order.'), answered(resting(2)));
    await send(once);
    expect(await send(then)).toMatchObject({ definite: true, accepted: true });
  });

  it('of several orders signed together, each that opens counts, and one too many stops them all', async () => {
    const { go, world } = await real();
    const together = (...orders: PlaceUserOrderIntent[]): VenueIntent => ({
      kind: 'place_orders',
      orders,
      actionKey: 'orders:real:together',
    });
    world.answers.push(answered(resting(1), { error: 'Insufficient margin to place order.' }));
    await go(together(order('order:real:a1'), order('order:real:a2')));
    // 40 is taken. Four more would be 200: none of them goes, and none of them takes room.
    const four = ['b1', 'b2', 'b3', 'b4'].map((n) => order(`order:real:${n}`));
    expect(await locked(go(together(...four)))).toMatch(/largest total/);
    world.answers.push(answered(resting(3), resting(4)));
    await go(together(order('order:real:c1'), order('order:real:c2')));
    expect(world.sent).toHaveLength(2);
  });

  it('after the end nothing opens, and everything that gets somebody out still goes', async () => {
    const { go, world } = await real({ endsAt: '2027-01-10T11:00:00Z', accounts: [strangerKey.address.toLowerCase()] });
    expect(await locked(go(order('order:real:late')))).toMatch(/has ended/);
    expect(
      await locked(
        go({
          kind: 'usd_send',
          asset: PERP_COLLATERAL_ASSET,
          amount: a('1'),
          destination: strangerKey.address,
          sendKey: 'send:real:1',
        }),
      ),
    ).toMatch(/has ended/);
    const out: VenueIntent[] = [
      order('order:real:close', { side: 'sell', type: 'market', timeInForce: 'IOC', reduceOnly: true, amount: a('50') }),
      { kind: 'cancel_order', symbol: 'ETH-PERP', clientOrderKey: 'order:real:1' },
      {
        kind: 'cancel_orders',
        orders: [{ symbol: 'ETH-PERP', venueClientOrderId: venueClientOrderId(REAL.venueId, 'order:real:2') }],
      },
      {
        kind: 'withdraw',
        asset: USDC,
        amount: a('5000'),
        destination: OWNER,
        withdrawalKey: 'withdraw:real:1',
      },
    ];
    for (const intent of out) await go(intent);
    expect(world.sent.map(({ action }) => action.type)).toEqual(['order', 'cancelByCloid', 'cancelByCloid', 'withdraw3']);
  });

  // Catches: money that leaves for somebody else's address under the name of a withdrawal, while the lock lets nothing be sent.
  it('money always goes home to the own wallet, and to no other address without a release to send', async () => {
    const chain = REAL.circle.chains[0];
    if (chain === undefined) throw new Error('TEST no network to withdraw to');
    const withdrawal = (destination: string, amount: string, key: string, over: { readonly viaCircle?: boolean } = {}): VenueIntent => ({
      kind: 'withdraw',
      asset: USDC,
      amount: a(amount),
      destination,
      withdrawalKey: `withdraw:real:${key}`,
      ...(over.viaCircle ? { route: { chainId: chain.chainId, networkFee: a('1'), openingFee: a('0') } } : {}),
    });
    const stranger = strangerKey.address;
    const shut = await real();
    for (const viaCircle of [false, true])
      expect(await locked(shut.go(withdrawal(stranger, '5', `a${viaCircle}`, { viaCircle })))).toMatch(/does not allow/);
    shut.world.file = null;
    for (const viaCircle of [false, true]) {
      expect(await locked(shut.go(withdrawal(stranger, '5', `b${viaCircle}`, { viaCircle })))).toMatch(/there is no release/);
      await shut.go(withdrawal(OWNER, '5000', `c${viaCircle}`, { viaCircle }));
    }
    expect(shut.world.sent.map(({ action }) => action.type)).toEqual(['withdraw3', 'sendToEvmWithData']);

    const sends = await real({ allows: ['send'] });
    expect(await locked(sends.go(withdrawal(stranger, '101', 'd')))).toMatch(/largest single amount/);
    await sends.go(withdrawal(stranger, '100', 'e'));
    expect(await locked(sends.go(withdrawal(stranger, '51', 'f', { viaCircle: true })))).toMatch(/largest total/);
    expect(sends.world.sent).toHaveLength(1);
  });

  it('a file that is taken away or changed shuts at once, without a restart', async () => {
    const { go, prepare, send, world } = await real();
    const ready = await prepare(order('order:real:ready'));
    world.file = (world.file ?? '').replace('single amount: 100', 'single amount: 900');
    expect(await locked(send(ready))).toMatch(/signature does not belong|cannot be read/);
    world.file = null;
    expect(await locked(go(order('order:real:1')))).toMatch(/there is no release/);
    expect(world.sent).toHaveLength(0);
  });
});
