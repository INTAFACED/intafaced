import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import { parseAmount } from '@intafaced/money-math';
import { releaseText, type RealMoneyLockOptions } from '@intafaced/real-money-lock';
import { createTestClient, createWalletClient, http, keccak256, parseAbi, parseEther, toHex, type Hex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { baseSepolia } from 'viem/chains';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { moneyGate } from '../src/real-money.js';
import { nodesBefore, type Nodes } from './support/nodes.js';
import { until, usd, World, type Human, type Stranger } from './support/world.js';

/**
 * A payment by a link as it goes on Base, behind the founders' lock: the whole way runs on a network of this machine, and only the lock is told that these
 * dollars are real. The two founders are made up here.
 */
let w: World;
let nodes: Nodes;
beforeAll(async () => {
  w = await World.create({ town: false });
  w.env.GET_PAID_SENDS = 'buyer';
  nodes = await nodesBefore(w.chain.url);
  w.env.GET_PAID_RPC_URL = nodes.url;
  await w.start();
  // As on a database that began on Base: every row from here on says so by itself.
  await w.app.sql`UPDATE network SET chain_id = 8453`;
});
afterAll(async () => {
  await w.stop();
  nodes.stop();
});

const founder = (name: string) => privateKeyToAccount(keccak256(toHex(`intafaced TEST founder ${name}`)));
const [one, other, stranger] = [founder('one'), founder('other'), founder('stranger')];
const COMMIT = 'a'.repeat(40);
const ENV = { APP_ENV: 'prod', REAL_MONEY_RELEASE_FILE: '/release.json', REAL_MONEY_FOUNDERS: `${one.address},${other.address}` };
const signedBy = async (text: string, ...who: PrivateKeyAccount[]) =>
  JSON.stringify({ text, signatures: await Promise.all(who.map((f) => f.signMessage({ message: text }))) });
/** What the founders put their names under: this build, this seller, $500 at once and $510 in a day. */
const releaseFor = (seller: Human, more: Partial<Parameters<typeof releaseText>[0]> = {}): string =>
  releaseText({
    commit: COMMIT,
    network: 'mainnet',
    allows: ['send'],
    accounts: [seller.wallet.address.toLowerCase()],
    largest: parseAmount('500'),
    largestPerDay: parseAmount('510'),
    endsAt: new Date(Math.floor(Date.now() / 1000) * 1000 + 30 * 86_400_000),
    ...more,
  });
/** From here on the service takes its dollars for real ones. Returns why each was refused, as its log says it. */
function onBase(file: string | null, more: Omit<RealMoneyLockOptions, 'tally'> = {}): string[] {
  const why: string[] = [];
  const log = { warn: ({ reason }: { reason?: string }) => void why.push(reason ?? ''), error: () => undefined };
  const time = () => w.app.head?.time ?? null;
  // This network's time runs ahead of ours, so the machine's clock goes with it here.
  const clock = () => new Date(Number(time() ?? 0n) * 1000);
  const lock = { env: ENV, builtFrom: () => COMMIT, readRelease: () => file, clock, ...more };
  Object.assign(w.app, { gate: moneyGate({ sql: w.app.sql, log: log as never, time }, 8_453, lock) });
  return why;
}
/** Nothing of an earlier test takes up the founders' day. What really came would be counted again, so it is put two days back once it is final. */
const aNewDay = async () => {
  await w.finish();
  const open = () => w.app.sql`SELECT 1 FROM payments WHERE seen = 'paid' AND outcome IS NULL`;
  await until('what came before to be final', open, { good: (rows) => rows.length === 0 });
  await w.app.sql.begin(async (tx) => {
    await tx`UPDATE payments SET seen_at = seen_at - 172800 WHERE seen = 'paid'`;
    await tx`TRUNCATE real_money_taken`;
  });
};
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
    ['release_ended', await signedBy(good, one, other), { clock: () => new Date(Date.now() + 60 * 86_400_000) }],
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
  await aNewDay();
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

const opens = (buyer: Stranger, code: string, id: string = randomUUID()) => ({
  params: { code },
  body: { id, wallet: buyer.wallet.address, name: '@sam' },
});
/** A sale that is paid for good. */
const paid = async (seller: Human, amount: string) => {
  const buyer = await w.stranger(1_000);
  const { code } = await sale(seller, amount);
  const id = await w.buy(buyer, code);
  await sends(buyer.wallet, (await w.ok(buyer, call.OPEN_BUY_SEND, { params: { id } })).send);
  await until('it to arrive', () => w.read(buyer, id), { good: (p) => p.payments[0]?.state === 'arrived' });
  await w.finish();
  const sold = () => w.ok(seller, call.SALE_READ, { params: { code } });
  const [came] = (await until('it to be final', sold, { good: (s) => s.came[0]?.final === true })).came;
  if (!came) throw new Error('nothing came');
  return came;
};

// Catches: a refund that was begun in time and is handed out again, or taken back signed, once the founders' release no longer holds.
it('a refund begun in time gives nothing to sign, and its signature isn’t taken, once the release is gone', async () => {
  const seller = await w.person('refunder');
  await aNewDay();
  const file = await signedBy(releaseFor(seller), one, other);
  onBase(file);
  const came = await paid(seller, '10');
  const id = randomUUID();
  const back = { params: { id: came.id }, body: { id, amount: '10', left: '10' } };
  const { toSign } = await w.ok(seller, call.BACKS_CREATE, back);
  const signed = { params: { id }, body: await w.signed(seller.wallet, toSign) };
  const planted: [string, string | null, Omit<RealMoneyLockOptions, 'tally'>?][] = [
    ['release_ended', file, { clock: () => new Date(Date.now() + 60 * 86_400_000) }],
    ['release_missing', null],
    ['signature_missing', await signedBy(releaseFor(seller), one)],
    ['other_build', file, { builtFrom: () => 'b'.repeat(40) }],
  ];
  for (const [reason, now, more] of planted) {
    const why = onBase(now, more);
    expect([reason, await w.no(seller, call.BACKS_CREATE, back)]).toEqual([reason, '403 get_paid.real_money_shut']);
    expect([reason, await w.no(seller, call.BACK_SIGN, signed)]).toEqual([reason, '403 get_paid.real_money_shut']);
    expect(why).toEqual([reason, reason]);
  }
  onBase(file);
  await w.ok(seller, call.BACK_SIGN, signed);
});

// Catches: buyers who sign what we hand out and send it past us, more than the day allows; a payment that goes after the end; a day that stays full for nothing.
it('the day counts what is handed out to sign, nothing can be paid after the end, and what was never paid gives its room back', async () => {
  const seller = await w.person('counted');
  await aNewDay();
  const endsAt = new Date((Number((await w.chain.read.getBlock()).timestamp) + 300) * 1000);
  const why = onBase(await signedBy(releaseFor(seller, { endsAt }), one, other));
  const [first, second] = [await w.stranger(500), await w.stranger(500)];
  const { toSign } = await w.ok(first, call.OPEN_BUYS_CREATE, opens(first, (await sale(seller, '500')).code));
  expect(BigInt(String(toSign[0]?.typedData.message['validBefore']))).toBe(BigInt(endsAt.getTime() / 1000));
  const big = opens(second, (await sale(seller, '500')).code);
  expect(await w.no(second, call.OPEN_BUYS_CREATE, big)).toBe('403 get_paid.real_money_shut');
  expect(why).toEqual(['day_total_reached']);

  // The first one was never paid. Once the network can't take it any more, by a block that stays, its room is free again. What was paid keeps its own.
  const small = await w.stranger(10);
  const id = await w.buy(small, (await sale(seller, '10')).code);
  await sends(small.wallet, (await w.ok(small, call.OPEN_BUY_SEND, { params: { id } })).send);
  await until('it to arrive', () => w.read(small, id), { good: (p) => p.payments[0]?.state === 'arrived' });
  const counted = async () =>
    (await w.app.sql<{ usd: string }[]>`SELECT trim_scale(usd)::text AS usd FROM real_money_taken`).map((r) => r.usd).sort();
  expect(await counted()).toEqual(['10', '500']);
  await w.wait(400n);
  await w.finish();
  await until('the room to be free', counted, { good: (all) => all.join() === '10' });
});

// Catches: a transfer that came without the link and leaves the founders' day looking empty, also while a slow node is asked what else is free; a payment of another network that goes back as real money.
it('what a seller says was for a sale counts into the day, and nothing of another network goes back', async () => {
  const [seller, buyer, next] = [await w.person('byhand'), await w.stranger(500), await w.stranger(500)];
  await aNewDay();
  const why = onBase(await signedBy(releaseFor(seller), one, other));
  let isFreed = () => undefined as void;
  const slow = new Promise<void>((done) => (isFreed = done));
  const freeing = vi.fn(() => slow);
  Object.assign(w.app.gate, { free: freeing });
  await until('what is free to be asked', () => freeing.mock.calls.length, { good: (n) => n > 0 });
  const { code } = await sale(seller, '300');
  const transfer = parseAbi(['function transfer(address to, uint256 amount) returns (bool)']);
  const args = [seller.wallet.address, usd(300)] as const;
  await (await wallet(buyer.wallet)).writeContract({ address: w.app.network.at.token, abi: transfer, functionName: 'transfer', args });
  const loose = async () => (await w.ok(seller, call.SALE_READ, { params: { code } })).loose ?? [];
  const [came] = await until('it to be seen', loose, { good: (all) => all.length === 1 });
  const { payment } = await w.ok(seller, call.BY_HAND_TAKE, {
    params: { code },
    body: { tx: came?.tx ?? '', log: came?.log ?? 0, as: 'paid' },
  });
  expect(await w.no(next, call.OPEN_BUYS_CREATE, opens(next, (await sale(seller, '211')).code))).toBe('403 get_paid.real_money_shut');
  expect(why).toEqual(['day_total_reached']);
  isFreed();

  await w.finish();
  const back = () => ({ params: { id: payment }, body: { id: randomUUID(), amount: '1', left: '300' } });
  // The same payment, if its row said that it came on a test network.
  expect((await w.app.sql<{ chain_id: number }[]>`SELECT chain_id FROM payments WHERE id::text = ${payment}`)[0]?.chain_id).toBe(8_453);
  await w.app.sql`UPDATE payments SET chain_id = 84532 WHERE id::text = ${payment}`;
  expect(await w.no(seller, call.BACKS_CREATE, back())).toBe('403 get_paid.real_money_shut');
  expect(why).toEqual(['day_total_reached', 'other_network']);
  await w.app.sql`UPDATE payments SET chain_id = 8453 WHERE id::text = ${payment}`;
  await w.ok(seller, call.BACKS_CREATE, back());
});

// Catches: the founders' count that waits for a connection which other refunds hold, each for the next, until nobody is answered any more.
it('eight sellers who refund in the same moment are all answered, and the service goes on', async () => {
  const sellers = await Promise.all(Array.from({ length: 8 }, (_, i) => w.person(`busy${i}`)));
  await aNewDay();
  const accounts = sellers.map((s) => s.wallet.address.toLowerCase());
  const [first] = sellers;
  if (!first) throw new Error('nobody sells');
  onBase(await signedBy(releaseFor(first, { accounts }), one, other));
  const all: { seller: Human; came: string }[] = [];
  for (const seller of sellers) all.push({ seller, came: (await paid(seller, '20')).id });
  for (const { seller } of all) await wallet(seller.wallet);
  // As on Base, where nobody gives out coins for the fee, one seller after the other.
  const { practice } = w.app;
  Object.assign(w.app, { practice: null });
  try {
    const answers: number[] = [];
    for (const { seller, came } of all)
      void w
        .ask(seller, call.BACKS_CREATE, { params: { id: came }, body: { id: randomUUID(), amount: '1', left: '20' } })
        .then((r) => answers.push(r.status));
    await until('all eight to be answered', () => answers, { good: (got) => got.length === 8, seconds: 15 });
    expect(answers).toEqual(Array(8).fill(200));
    expect((await fetch(`${w.url}/ready`)).status).toBe(200);
  } finally {
    Object.assign(w.app, { practice });
  }
});

// Catches: a stranger who names somebody else's wallet, signs nothing, and takes the founders' whole day from everybody who wants to pay.
it('a wallet that nobody has shown to be theirs takes nothing of the day, and its owner shows it once', async () => {
  const [seller, rich, stranger] = [await w.person('proof'), await w.stranger(1_000), await w.stranger()];
  await aNewDay();
  onBase(await signedBy(releaseFor(seller), one, other));
  const { code } = await sale(seller, '500');
  const taken = async () => (await w.app.sql`SELECT 1 FROM real_money_taken`).length;
  const names = async (who: Stranger, proof?: { at: number; signature: string }) => {
    const body = { id: randomUUID(), wallet: rich.wallet.address, name: '@sam', ...(proof && { proof }) };
    const { status, json } = await w.askOnce(who, call.OPEN_BUYS_CREATE, { params: { code }, body });
    return status === 200 ? 'ok' : `${status} ${JSON.stringify(json).match(/"code":"([^"]+)"/)?.[1] ?? ''}`;
  };
  expect(await names(stranger)).toBe('412 get_paid.prove_wallet');
  // Their own yes, the owner's for the owner's browser, for another link, and one from twenty minutes ago.
  expect(await names(stranger, await w.proof(stranger, code))).toBe('400 get_paid.signature_wrong');
  expect(await names(stranger, await w.proof(rich, code))).toBe('400 get_paid.signature_wrong');
  expect(await names(rich, await w.proof(rich, (await sale(seller, '20')).code))).toBe('400 get_paid.signature_wrong');
  expect(await names(rich, await w.proof(rich, code, Math.floor(Date.now() / 1000) - 1_200))).toBe('409 get_paid.over');
  expect(await taken()).toBe(0);
  expect((await w.app.sql`SELECT 1 FROM members WHERE wallet = ${rich.wallet.address.toLowerCase()}`).length).toBe(0);

  expect(await names(rich, await w.proof(rich, code))).toBe('ok');
  expect(await taken()).toBe(1);
  // The same browser with the same wallet isn't asked again, and the same link is the same payment. A day that is full says so for any other.
  expect(await names(rich)).toBe('ok');
  expect(await taken()).toBe(1);
  expect(await w.no(rich, call.OPEN_BUYS_CREATE, opens(rich, (await sale(seller, '20')).code))).toBe('403 get_paid.real_money_shut');
});

// Catches: one payment that the node never answers about, which holds up every other payment and every refund.
it('a node that stays silent about one payment holds up nobody else', async () => {
  const [seller, silent, next] = [await w.person('silence'), await w.stranger(20), await w.stranger(10)];
  await aNewDay();
  onBase(await signedBy(releaseFor(seller), one, other));
  const came = await paid(seller, '20');
  const hands = async (buyer: Stranger, amount: string) => {
    const id = await w.buy(buyer, (await sale(seller, amount)).code);
    return { id, send: (await w.ok(buyer, call.OPEN_BUY_SEND, { params: { id } })).send };
  };
  const [never, theirs] = [await hands(silent, '20'), await hands(next, '10')];
  nodes.silentOn = silent.wallet.address.slice(2).toLowerCase();
  try {
    await sends(silent.wallet, never.send);
    await until('the node to keep silent', () => nodes.kept, { good: (n) => n > 0 });
    await sends(next.wallet, theirs.send);
    await until('the other to arrive', () => w.read(next, theirs.id), { good: (p) => p.payments[0]?.state === 'arrived', seconds: 15 });
    await w.rounds(20);
    expect((await fetch(`${w.url}/ready`)).status).toBe(200);
    expect((await w.read(silent, never.id)).payments[0]?.state).not.toBe('arrived');
    const back = { params: { id: came.id }, body: { id: randomUUID(), amount: '1', left: '20' } };
    expect((await w.ok(seller, call.BACKS_CREATE, back)).toSign).toHaveLength(1);
  } finally {
    nodes.silentOn = null;
  }
  const arrives = { good: (p: Awaited<ReturnType<typeof w.read>>) => p.payments[0]?.state === 'arrived', seconds: 40 };
  await until('the silent one to arrive too', () => w.read(silent, never.id), arrives);
});

/** A link of its own: a sale at a till ends by our clock, and from here on the network's runs ahead of it. */
const link = async (seller: Human, amount: string) => (await w.offer(seller, { kind: 'once', title: 'A table', amount })).code;

// Catches: one link that nobody paid, and a node without an answer about a final block, which together leave the service without sight for everybody.
it.each(['says no', 'stays silent'])(
  'a node that %s when asked whether something was paid keeps its room taken, and the service goes on',
  async (how) => {
    const [seller, buyer] = [await w.person(how.replace(' ', '')), await w.stranger(20)];
    await aNewDay();
    onBase(await signedBy(releaseFor(seller), one, other));
    const counted = () => w.app.sql`SELECT 1 FROM real_money_taken`;
    await w.ok(buyer, call.OPEN_BUYS_CREATE, opens(buyer, await link(seller, '20')));
    const before = nodes.failed + nodes.kept;
    Object.assign(nodes, how === 'says no' ? { mute: true } : { silentOn: buyer.wallet.address.slice(2).toLowerCase() });
    try {
      await w.wait(700n);
      await w.finish();
      await until('the node to be asked', () => nodes.failed + nodes.kept, { good: (n) => n > before });
      await w.rounds(20);
      expect((await fetch(`${w.url}/ready`)).status).toBe(200);
      expect(await counted()).toHaveLength(1);
    } finally {
      Object.assign(nodes, { mute: false, silentOn: null });
    }
    await until('the room to be free', counted, { good: (rows) => rows.length === 0 });
  },
);

// Catches: two days' money within one, by a payment that arrives in its last second or by a clock of ours that jumps ahead.
it('a day goes by the network’s own time, and ends 24 hours after a payment could last arrive', async () => {
  const [seller, buyer, next] = [await w.person('dayend'), await w.stranger(500), await w.stranger(500)];
  await aNewDay();
  const file = await signedBy(releaseFor(seller), one, other);
  const why = onBase(file);
  const now = () => w.app.head?.time ?? 0n;
  const id = randomUUID();
  const { toSign } = await w.ok(buyer, call.OPEN_BUYS_CREATE, opens(buyer, await link(seller, '500'), id));
  const before = BigInt(String(toSign[0]?.typedData.message['validBefore']));
  await w.ok(buyer, call.OPEN_BUY_SIGN, { params: { id }, body: await w.signed(buyer.wallet, toSign) });
  const { send } = await w.ok(buyer, call.OPEN_BUY_SEND, { params: { id } });
  await w.wait(before - 60n - now());
  await sends(buyer.wallet, send);
  await until('it to arrive', () => w.read(buyer, id), { good: (p) => p.payments[0]?.state === 'arrived' });
  await w.finish();

  const asks = async () => w.no(next, call.OPEN_BUYS_CREATE, opens(next, await link(seller, '500')));
  const shut = '403 get_paid.real_money_shut';
  await w.wait(before + 86_400n - 120n - now());
  expect(await asks()).toBe(shut);
  onBase(file, { clock: () => new Date((Number(now()) + 86_400) * 1000) });
  expect(await asks()).toBe(shut);
  expect(why).toEqual(['day_total_reached']);
  const jumped = onBase(file, { clock: () => new Date((Number(now()) + 86_400) * 1000) });
  expect(await asks()).toBe(shut);
  expect(jumped).toEqual(['clock_unsure']);
  onBase(file);
  await w.wait(before + 86_400n + 1n - now());
  expect((await w.ok(next, call.OPEN_BUYS_CREATE, opens(next, await link(seller, '500')))).toSign).toHaveLength(1);
});

const held = async () =>
  (await w.app.sql<{ usd: string }[]>`SELECT trim_scale(usd)::text AS usd FROM real_money_taken`).map((r) => r.usd).sort();
/** The same wallet in another browser. */
const elsewhere = async ({ wallet: same }: Stranger): Promise<Stranger> => ({ ...(await w.stranger()), wallet: same });

// Catches: one payment that counts again each time its link is opened, or arrives twice because two devices had its words.
it('a link opened again by the same wallet is one payment, which counts once and is paid once', async () => {
  const [seller, laptop] = [await w.person('again'), await w.stranger(510)];
  const phone = await elsewhere(laptop);
  await aNewDay();
  onBase(await signedBy(releaseFor(seller), one, other));
  const code = await link(seller, '500');
  const first = opens(laptop, code);
  const words = (await w.ok(laptop, call.OPEN_BUYS_CREATE, first)).toSign;
  for (let i = 0; i < 4; i++) await w.ok(i % 2 === 0 ? phone : laptop, call.OPEN_BUYS_CREATE, opens(i % 2 === 0 ? phone : laptop, code));
  // Too late for the words of before, and nothing says yet that they can't arrive any more.
  await w.wait(601n);
  const id = randomUUID();
  const { toSign } = await w.ok(phone, call.OPEN_BUYS_CREATE, opens(phone, code, id));
  expect(await held()).toEqual(['500']);
  const [was, is] = [words[0]?.typedData.message, toSign[0]?.typedData.message];
  expect(is?.['nonce']).toBe(was?.['nonce']);
  expect(BigInt(String(is?.['validBefore']))).toBeGreaterThan(BigInt(String(was?.['validBefore'])));
  expect(await w.no(laptop, call.OPEN_BUY_SIGN, { params: { id: first.body.id }, body: await w.signed(laptop.wallet, words) })).toBe(
    '404 get_paid.not_found',
  );
  await w.ok(phone, call.OPEN_BUY_SIGN, { params: { id }, body: await w.signed(phone.wallet, toSign) });
  await sends(phone.wallet, (await w.ok(phone, call.OPEN_BUY_SEND, { params: { id } })).send);
  await until('it to arrive', () => w.read(phone, id), { good: (p) => p.payments[0]?.state === 'arrived' });
  expect([await held(), await w.balance(seller)]).toEqual([['500'], usd(500)]);
  // What is paid is paid. The next one by this link is another purchase.
  const small = await link(seller, '10');
  const ten = await w.buy(phone, small);
  const next = await w.ok(laptop, call.OPEN_BUYS_CREATE, opens(laptop, small)).then(
    () => 'words',
    () => 'no',
  );
  expect([next, await held(), (await w.read(phone, ten)).payments[0]?.amount]).toEqual(['no', ['10', '500'], '10']);
});

// Catches: a wallet whose open payments count for more than it holds, and free days that count a month for an empty one.
it('what one wallet has open never counts for more than it holds', async () => {
  const [seller, ten, empty] = [await w.person('manylinks'), await w.stranger(10), await w.stranger()];
  await aNewDay();
  onBase(await signedBy(releaseFor(seller), one, other));
  const links = await Promise.all(Array.from({ length: 5 }, () => link(seller, '6')));
  const got = await Promise.all(links.map((code) => w.ask(ten, call.OPEN_BUYS_CREATE, opens(ten, code))));
  expect(got.map(({ status }) => status).sort()).toEqual([200, 429, 429, 429, 429]);
  expect(JSON.stringify(got.find(({ status }) => status === 429)?.json)).toContain('get_paid.too_many');
  expect(await held()).toEqual(['6']);
  // What still fits goes.
  await w.ok(ten, call.OPEN_BUYS_CREATE, opens(ten, await link(seller, '4')));
  expect(await held()).toEqual(['4', '6']);

  const club = await w.offer(seller, { kind: 'member', title: 'Club', amount: '10', every: 'month', freeDays: 7 });
  expect((await w.ask(empty, call.OPEN_BUYS_CREATE, opens(empty, club.code))).status).not.toBe(200);
  const rich = await w.stranger(1_000);
  expect((await w.ask(rich, call.OPEN_BUYS_CREATE, opens(rich, club.code))).status).not.toBe(200);
  expect(await held()).toEqual(['4', '6']);

  // Once the network can't take them any more, the wallet may open others.
  await w.wait(700n);
  await w.finish();
  await until('the room to be free', held, { good: (all) => all.length === 0 });
  await w.ok(ten, call.OPEN_BUYS_CREATE, opens(ten, links[4] ?? ''));
  expect(await held()).toEqual(['6']);
});

// Catches: a payment opened again in the very moment in which its first time is found to be over: its room is given away, or it arrives and nobody sees it.
it('one that is opened again while the node is asked about its end keeps its room, and is seen when it arrives', async () => {
  const [seller, buyer] = [await w.person('moment'), await w.stranger(20)];
  await aNewDay();
  onBase(await signedBy(releaseFor(seller), one, other));
  const { gate } = w.app;
  let frees = true;
  const free: typeof gate.free = (network, final) => (frees ? gate.free(network, final) : Promise.resolve());
  Object.assign(w.app, { gate: { ...gate, free } });
  const code = await link(seller, '20');
  const { toSign } = await w.ok(buyer, call.OPEN_BUYS_CREATE, opens(buyer, code));
  const nonce = String(toSign[0]?.typedData.message['nonce']).slice(2);
  // Its time is over by a final block, and nobody can say yet whether it was paid.
  nodes.mute = true;
  await w.wait(700n);
  await w.finish();
  frees = false;
  await w.rounds(3);
  const { asked, go } = nodes.hold(nonce);
  nodes.mute = false;
  await asked;
  const id = randomUUID();
  const again = (await w.ok(buyer, call.OPEN_BUYS_CREATE, opens(buyer, code, id))).toSign;
  go();
  await w.rounds(10);
  // The same for the founders' count, which has read the old end before.
  const final = w.app.head?.final;
  if (!final) throw new Error('no block yet');
  await w.app.sql`UPDATE payments SET valid_before = ${final.time} WHERE nonce = ${`0x${nonce}`}`;
  const isUnused = async () => {
    await w.app.sql`UPDATE payments SET valid_before = ${String(again[0]?.typedData.message['validBefore'])} WHERE nonce = ${`0x${nonce}`}`;
    return true;
  };
  await gate.free({ isUnused }, final);
  expect(await held()).toEqual(['20']);
  await w.ok(buyer, call.OPEN_BUY_SIGN, { params: { id }, body: await w.signed(buyer.wallet, again) });
  await sends(buyer.wallet, (await w.ok(buyer, call.OPEN_BUY_SEND, { params: { id } })).send);
  await until('it to arrive', () => w.read(buyer, id), { good: (p) => p.payments[0]?.state === 'arrived' });
});
