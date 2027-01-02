import { beforeEach, describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { MemoryLedger, formatAmount, parseAmount, recipes, venueBuilderAccount, venueBuilderFeeReceivable } from '@intafaced/ledger-client';
import { operatorReverse } from '@intafaced/ledger-client/recipes';
import type { RecipePoster } from '@intafaced/ledger-client/post-recipe';
import type { PlaceUserOrderIntent, UserVenue, UserVenueAccount, VenueIntent } from '@intafaced/venue-contracts';
import { HyperliquidTestnetUserVenue, PERP_COLLATERAL_ASSET, type FetchLike } from '@intafaced/venue-hyperliquid';
import { TEST_VENUE_MARKETS, TestVenueSimulator, type TestVenueTypedData } from '@intafaced/venue-sim';
import { tradeLedgerOver } from '../ledger-client.js';
import { collectBuilderFees } from './builder-fee-collect.js';
import { bringClaimsOver, claimOwnFees } from './own-funds-claim.js';
import { MemoryOwnFundsSweepStore } from './own-funds-sweep-store.js';
import { sweepOwnFunds } from './own-funds-sweep.js';
import { claimReader } from './wire.js';

const a = parseAmount;
const keyOf = (name: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST own-funds-claim ${name}`)));
const signs = (key: ReturnType<typeof keyOf>) => ({
  address: key.address.toLowerCase(),
  sign: async (typedData: unknown) => {
    const { domain, types, primaryType, message } = typedData as TestVenueTypedData;
    return key.signTypedData({ domain, types, primaryType, message });
  },
});
const [ours, trader, other] = [signs(keyOf('builder')), signs(keyOf('trader')), signs(keyOf('other'))];
const USER = '11111111-1111-4111-8111-1111111111c1';

let sim: TestVenueSimulator;
let ledger: MemoryLedger & RecipePoster;
let clock: number;
const accountOf = (owner: string): UserVenueAccount => ({ venueId: sim.venue.id, owner, subAccount: null });
const press = async ({ address, sign }: typeof ours, intent: VenueIntent) => {
  const prepared = await sim.prepare(accountOf(address), { role: 'owner', address }, intent);
  return sim.submit(prepared, { digest: prepared.digest, signature: await sign(prepared.typedData), signedBy: address });
};
const free = async (owner: string) =>
  formatAmount((await sim.balances(accountOf(owner))).value.find((b) => b.asset === 'USDC')?.free ?? a('0'));
const claim = (venue: UserVenue = sim, over = {}) => claimOwnFees({ venue, builder: ours.address, signer: ours, ...over });
const collect = () => collectBuilderFees({ reader: claimReader(sim), builder: ours.address, ledger });
const owedToUs = async () => formatAmount(-(await ledger.balance(venueBuilderFeeReceivable(sim.venue.id, 'USDC'))).amount);
const heldByUs = async () => formatAmount(-(await ledger.balance(venueBuilderAccount(sim.venue.id, 'USDC'))).amount);

/** Sells a coin with our fee on it, and books what we earned, as the poster does. Answers the fee. */
async function earn(n: number, amount = '0.1'): Promise<string> {
  const order: PlaceUserOrderIntent = {
    kind: 'place_order',
    symbol: 'BTC-USDC',
    side: 'sell',
    type: 'limit',
    amount: a(amount),
    price: a('50000'),
    timeInForce: 'IOC',
    reduceOnly: false,
    clientOrderKey: `order:${USER}:claim:${n}`,
    builderFee: { builder: ours.address, feeBps: a('5') },
  };
  expect(await press(trader, order)).toMatchObject({ accepted: true });
  const fill = (await sim.fills(accountOf(trader.address), new Date(0))).value.at(-1)!;
  await ledger.post(
    recipes.builderFeeEarn({
      venueId: sim.venue.id,
      venueAccount: trader.address,
      fillId: fill.fillId,
      assetId: fill.feeAsset,
      amount: fill.builderFee,
      userId: USER,
    }),
  );
  return formatAmount(fill.builderFee);
}

beforeEach(async () => {
  clock = Date.UTC(2026, 10, 14, 13);
  sim = new TestVenueSimulator({ clock: () => new Date((clock += 1000)), markets: TEST_VENUE_MARKETS });
  const { seedTestVenue } = await import('@intafaced/venue-sim');
  await seedTestVenue(sim);
  ledger = tradeLedgerOver(new MemoryLedger({ idempotencyConflict: 'refuse' }));
  sim.deposit(accountOf(trader.address), 'BTC', a('10'), 'deposit:test:claim');
  await press(trader, { kind: 'approve_builder_fee', builder: ours.address, maxFeeBps: a('5') });
});

describe('claimOwnFees', () => {
  // Catches: our fee that is earned and booked as owed, and stays at the exchange because nothing ever asks for it.
  it('what we earned is claimed, booked once, and leaves for our wallet, equal to the last digit at every step', async () => {
    const fee = await earn(1);
    expect(await owedToUs()).toBe(fee);
    expect(await collect()).toMatchObject({ read: 0 });

    expect(await claim()).toEqual({ status: 'claimed', owed: [{ asset: 'USDC', amount: a(fee) }] });
    expect(await free(ours.address)).toBe(fee);
    await collect();
    await collect();
    expect([await owedToUs(), await heldByUs()]).toEqual(['0', fee]);
    expect(await claim()).toEqual({ status: 'nothing_to_claim' });

    const swept = await sweepOwnFunds({
      venue: sim,
      builder: ours.address,
      signer: ours,
      float: a('1'),
      wallet: { walletId: 'test-chain:rewards', address: other.address },
      store: new MemoryOwnFundsSweepStore(),
      ledger,
    });
    expect(swept.status).toBe('sent');
  });

  // Catches: an answer that got lost after the money came, claimed or booked a second time; and one that got lost before, never asked for again.
  it('a lost answer is settled by what is still owed, whether the claim arrived or not', async () => {
    const first = await earn(1);
    const loses = (arrives: boolean): UserVenue =>
      new Proxy(sim as UserVenue, {
        get: (venue, name, self) =>
          name === 'submit'
            ? async (...sent: Parameters<UserVenue['submit']>) => {
                if (arrives) await venue.submit(...sent);
                return { definite: false, reason: 'connection_lost' };
              }
            : typeof Reflect.get(venue, name, self) === 'function'
              ? (Reflect.get(venue, name, self) as () => unknown).bind(venue)
              : Reflect.get(venue, name, self),
      });
    expect(await claim(loses(false))).toMatchObject({ status: 'unanswered' });
    expect(await free(ours.address)).toBe('0');
    expect(await claim(loses(true))).toMatchObject({ status: 'unanswered' });
    expect(await claim()).toEqual({ status: 'nothing_to_claim' });
    await collect();
    expect([await free(ours.address), await owedToUs(), await heldByUs()]).toEqual([first, '0', first]);

    const second = await earn(2, '0.2');
    await claim();
    await collect();
    expect(await heldByUs()).toBe(formatAmount(a(first) + a(second)));
    expect((await sim.builderClaims(ours.address)).value).toHaveLength(2);
  });

  // Catches: a claim of another builder booked as ours, and one whose booking got no answer taken for refused and never booked.
  it('only our own claims are booked, and one whose booking got no answer is booked by the next run, once', async () => {
    const fee = await earn(1);
    await claim();
    const mine = (await sim.builderClaims(ours.address)).value[0]!;
    const reader = {
      venueId: sim.venue.id,
      claims: async () => [mine, { ...mine, claimId: 'theirs', builder: other.address }].map((one) => ({ ...one, assetId: one.asset })),
    };
    for (const arrives of [false, true]) {
      const answerLost: RecipePoster = {
        postRecipe: async (call) => {
          if (arrives) await ledger.postRecipe(call);
          throw new Error('the answer got lost');
        },
      };
      await expect(collectBuilderFees({ reader, builder: ours.address, ledger: answerLost })).rejects.toThrow('got lost');
    }
    expect(await collectBuilderFees({ reader, builder: ours.address, ledger })).toMatchObject({ posted: 1, notOurs: 1, refused: [] });
    await Promise.all([1, 2].map(() => collectBuilderFees({ reader, builder: ours.address, ledger })));
    expect([await owedToUs(), await heldByUs()]).toEqual(['0', fee]);
  });

  // Catches: one booking that was taken back, which keeps every later claim out of our books.
  it('a claim whose booking was reversed is named on every run, and the ones after it are booked', async () => {
    await earn(1);
    await claim();
    await collect();
    const booked = ledger.journal().at(-1)!;
    const first = recipes.builderFeeReceive({
      venueId: sim.venue.id,
      claimId: (await sim.builderClaims(ours.address)).value[0]!.claimId,
      assetId: 'USDC',
      amount: a(await heldByUs()),
    });
    const mistake = operatorReverse({
      ...{ originalTxId: booked.id, entries: first.entries, ordinal: '1', why: 'TEST mistake', caseRef: 'TEST-1' },
    });
    const taken = await ledger.post(mistake);
    const second = await earn(2, '0.2');
    await claim();
    for (let run = 0; run < 2; run += 1)
      expect(await collect()).toMatchObject({ posted: 1, refused: [{ code: 'ledger.posting_reversed' }] });
    expect(await heldByUs()).toBe(second);

    // The reversal was the mistake: once it is taken back the claim is in our books again, and no later run adds it a second time.
    await ledger.post(
      operatorReverse({ originalTxId: taken.id, entries: mistake.entries, ordinal: '1', why: 'TEST put right', caseRef: 'TEST-2' }),
    );
    for (let run = 0; run < 2; run += 1) expect(await collect()).toMatchObject({ posted: 2, refused: [] });
    expect(a(await heldByUs())).toBe(a(second) + first.entries[0]!.amount);
  });

  // Catches: a claim signed by a key that isn't the address's own, or a silence where somebody has to sign.
  it('asks for nothing below a dollar, and names what it waits for', async () => {
    await earn(1, '0.01');
    expect(await claim()).toEqual({ status: 'nothing_to_claim' });
    await earn(2);
    expect(await claim(sim, { signer: null })).toEqual({ status: 'waiting', reason: 'trade.builder_signer_unset' });
    expect(await claim(sim, { signer: other })).toEqual({ status: 'waiting', reason: 'trade.builder_signer_mismatch' });
    sim.switches.builderTotalsUnknown = true;
    expect(await claim()).toEqual({ status: 'waiting', reason: 'trade.builder_fee_totals_unknown' });
    expect(await free(ours.address)).toBe('0');
  });

  // Catches: what was claimed lying on the side of our account from which nothing can be withdrawn, and more moved than is booked as ours.
  it('on Hyperliquid what was claimed is brought to where it can leave from, what is booked and no more, once', async () => {
    const now = Date.UTC(2026, 10, 14, 14);
    let [spot, perps] = ['12.34567891', '100'];
    const sent: Record<string, unknown>[] = [];
    const answers: Record<string, () => unknown> = {
      clearinghouseState: () => ({ marginSummary: { accountValue: perps }, withdrawable: perps, assetPositions: [], time: now }),
      spotClearinghouseState: () => ({ balances: [{ coin: 'USDC', total: spot, hold: '0' }] }),
      userAbstraction: () => 'default',
    };
    const fetch: FetchLike = async (url, init) => {
      const { type, action } = JSON.parse(init.body) as { type?: string; action?: Record<string, unknown> };
      const reply = (said: unknown, status = 200) => ({ ok: status === 200, status, text: async () => JSON.stringify(said) });
      if (url.endsWith('/info')) return answers[type!] ? reply(answers[type!]!()) : reply(`unexpected info ${type}`, 400);
      sent.push(action!);
      [spot, perps] = ['0.00000091', '112.345678'];
      return reply({ status: 'ok', response: { type: 'default' } });
    };
    const venue = new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch, clock: () => new Date(now) });
    const move = () => bringClaimsOver({ venue, builder: ours.address, signer: ours, ledger });
    expect(await move()).toEqual({ status: 'nothing_to_move' });

    const [venueId, assetId] = [venue.venue.id, 'USDC'];
    await ledger.post(
      recipes.builderFeeEarn({ venueId, venueAccount: '0xtrader', fillId: 'f1', assetId, amount: a('12.34567891'), userId: USER }),
    );
    await ledger.post(recipes.builderFeeReceive({ venueId, claimId: 'c1', assetId, amount: a('12.34567891') }));
    expect(await move()).toEqual({ status: 'moved', amount: a('12.345678') });
    expect(sent).toMatchObject([{ type: 'usdClassTransfer', amount: '12.345678', toPerp: true }]);
    const { value } = await venue.balances({ venueId, owner: ours.address, subAccount: null });
    expect(formatAmount(value.find((b) => b.asset === PERP_COLLATERAL_ASSET)!.free)).toBe('112.345678');
  });
});
