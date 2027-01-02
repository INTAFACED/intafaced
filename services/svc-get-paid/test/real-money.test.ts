import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { parseAmount } from '@intafaced/money-math';
import { releaseText, type RealMoneyLockOptions } from '@intafaced/real-money-lock';
import { createTestClient, createWalletClient, http, keccak256, parseEther, toHex, type Hex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { moneyGate } from '../src/real-money.js';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

/**
 * A payment by a link as it goes on Base, behind the founders' lock: the whole way runs on a network of this machine, and only the lock is told that these
 * dollars are real. The two founders are made up here.
 */
let w: World;
beforeAll(async () => {
  w = await World.create({ town: false });
  w.env.GET_PAID_SENDS = 'buyer';
  await w.start();
});
afterAll(() => w.stop());

const founder = (name: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST founder ${name}`)));
const [one, other, stranger] = [founder('one'), founder('other'), founder('stranger')];
const COMMIT = 'a'.repeat(40);
const ENV = { APP_ENV: 'prod', REAL_MONEY_RELEASE_FILE: '/release.json', REAL_MONEY_FOUNDERS: `${one.address},${other.address}` };
const signedBy = async (text: string, ...who: PrivateKeyAccount[]) =>
  JSON.stringify({ text, signatures: await Promise.all(who.map((f) => f.signMessage({ message: text }))) });
/** What the founders put their names under: this build, this seller, $500 at once and $510 in a day, for one day. */
const releaseFor = (seller: Human, more: Partial<Parameters<typeof releaseText>[0]> = {}): string =>
  releaseText({
    commit: COMMIT,
    network: 'mainnet',
    allows: ['send'],
    accounts: [seller.wallet.address.toLowerCase()],
    largest: parseAmount('500'),
    largestPerDay: parseAmount('510'),
    endsAt: new Date(Math.floor(Date.now() / 1000) * 1000 + 86_400_000),
    ...more,
  });
/** From here on the service takes its dollars for real ones. Returns why each was refused, as its log says it. */
function onBase(file: string | null, more: Omit<RealMoneyLockOptions, 'tally'> = {}): string[] {
  const why: string[] = [];
  const log = { warn: ({ reason }: { reason?: string }) => void why.push(reason ?? '') };
  const lock = { env: ENV, builtFrom: () => COMMIT, readRelease: () => file, ...more };
  Object.assign(w.app, { gate: moneyGate({ sql: w.app.sql, log: log as never }, 8_453, lock) });
  return why;
}
const sale = (seller: Human, amount: string) => w.offer(seller, { kind: 'sale', title: 'A chair', amount });
const wallet = async (account: PrivateKeyAccount) => {
  const transport = http(w.chain.url);
  await createTestClient({ mode: 'anvil', chain: baseSepolia, transport }).setBalance({ address: account.address, value: parseEther('1') });
  return createWalletClient({ account, chain: baseSepolia, transport });
};
const sends = async (account: PrivateKeyAccount, send: call.ToSend | null) => {
  if (send === null) throw new Error('nothing to send');
  await (await wallet(account)).sendTransaction({ to: send.to as Hex, data: send.data as Hex });
};

// Catches: any way to a signature or a payment of real dollars beside what both founders signed.
it('each planted mistake gives out nothing to sign and nothing to send', async () => {
  const [seller, buyer, late] = [await w.person('carpenter'), await w.stranger(2_000), await w.stranger(2_000)];
  const good = releaseFor(seller);
  // Signed while everything was right, so that the last step is tried as well as the first.
  onBase(await signedBy(good, one, other));
  const before = await w.buy(buyer, (await sale(seller, '10')).code);
  const planted: [string, string | null, Omit<RealMoneyLockOptions, 'tally'>?][] = [
    ['release_missing', null],
    ['signature_missing', await signedBy(good, one)],
    ['signature_not_a_founders', await signedBy(good, one, stranger)],
    ['other_build', await signedBy(good, one, other), { builtFrom: () => 'b'.repeat(40) }],
    ['not_production', await signedBy(good, one, other), { env: { ...ENV, APP_ENV: 'staging' } }],
    ['founders_unset', await signedBy(good, one, other), { env: { ...ENV, REAL_MONEY_FOUNDERS: '' } }],
    ['release_ended', await signedBy(good, one, other), { clock: () => new Date(Date.now() + 2 * 86_400_000) }],
    ['account_not_allowed', await signedBy(releaseFor(seller, { accounts: [stranger.address.toLowerCase()] }), one, other)],
    ['above_largest', await signedBy(releaseFor(seller, { largest: parseAmount('9') }), one, other)],
  ];
  for (const [reason, file, more] of planted) {
    const why = onBase(file, more);
    const { code } = await sale(seller, '10');
    const asked = { params: { code }, body: { id: randomUUID(), wallet: late.wallet.address, name: '@late' } };
    const { status, json } = await w.ask(late, call.OPEN_BUYS_CREATE, asked);
    expect([reason, status, JSON.stringify(json).includes('typedData')]).toEqual([reason, 403, false]);
    expect(await w.no(buyer, call.OPEN_BUY_SEND, { params: { id: before } })).toBe('403 get_paid.real_money_shut');
    expect(why).toEqual([reason, reason]);
  }
  expect([await w.balance(seller), await w.balance(buyer)]).toEqual([0n, usd(2_000)]);
});

// Catches: a release that still holds the two founders back on the day, and one that lets more go than they signed.
it('with both signatures $10 and $500 arrive once each, no cent more goes that day, and a refund goes back', async () => {
  const [seller, buyer] = [await w.person('joiner'), await w.stranger(2_000)];
  const why = onBase(await signedBy(releaseFor(seller), one, other));
  const pays = async (amount: string): Promise<string> => {
    const { code } = await sale(seller, amount);
    const id = await w.buy(buyer, code);
    const { send } = await w.ok(buyer, call.OPEN_BUY_SEND, { params: { id } });
    // Pressed again before it is there: the same payment, counted once.
    expect((await w.ok(buyer, call.OPEN_BUY_SEND, { params: { id } })).send).toEqual(send);
    await sends(buyer.wallet, send);
    await until('it to arrive', () => w.read(buyer, id), { good: (p) => p.payments[0]?.state === 'arrived' });
    return code;
  };
  const ten = await pays('10');
  await pays('500');
  expect(await w.balance(seller)).toBe(usd(510));
  expect(why).toEqual([]);

  const { code } = await sale(seller, '0.01');
  const more = { params: { code }, body: { id: randomUUID(), wallet: buyer.wallet.address, name: '@more' } };
  expect(await w.no(buyer, call.OPEN_BUYS_CREATE, more)).toBe('403 get_paid.real_money_shut');
  expect(why).toEqual(['day_total_reached']);

  await w.finish();
  const sold = () => w.ok(seller, call.SALE_READ, { params: { code: ten } });
  const [came] = (await until('it to be final', sold, { good: (s) => s.came[0]?.final === true })).came;
  // A refund is a payment too, so the founders' room for the day holds it back as well, until they sign for more.
  const id = randomUUID();
  const back = { params: { id: came?.id ?? '' }, body: { id, amount: '10', left: '10' } };
  expect(await w.no(seller, call.BACKS_CREATE, back)).toBe('403 get_paid.real_money_shut');
  onBase(await signedBy(releaseFor(seller, { largestPerDay: parseAmount('520') }), one, other));
  const { toSign } = await w.ok(seller, call.BACKS_CREATE, back);
  await w.ok(seller, call.BACK_SIGN, { params: { id }, body: await w.signed(seller.wallet, toSign) });
  await sends(seller.wallet, (await w.ok(seller, call.BACK_SEND, { params: { id } })).send);
  await until('the refund', sold, { good: (s) => s.came[0]?.back === '10' });
  expect([await w.balance(seller), await w.balance(buyer)]).toEqual([usd(500), usd(1_500)]);
});
