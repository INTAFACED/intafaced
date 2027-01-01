import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/personal-pay-contract';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { signWith, until, usd, World, type Human } from './support/world.js';

/** More than one round picks, and fewer than one person may have open. */
const IDLE = 55;
let w: World;
beforeAll(async () => {
  w = await World.create();
  await w.start();
});
afterAll(() => w?.stop());

async function signedLink(from: Human, { amount = '1', openForDays = 30 } = {}) {
  const key = privateKeyToAccount(generatePrivateKey());
  const made = await w.ok(from, call.LINKS_CREATE, { body: { id: randomUUID(), claimKey: key.address, amount, note: '', openForDays } });
  const { code } = made.link;
  await w.ok(from, call.LINK_SIGN, { at: { code }, body: await w.sign(from, made.toSign) });
  return { code, key };
}
const isOpen = (who: Human, code: string) => w.until('the newer link to be open', () => w.link(who, code), 'open');

it('links that nobody collects keep no newer link, collection, take-back or return from going out, and each goes once', async () => {
  const { sql } = w.app;
  await until('links to be possible', () => w.app.links, { good: (can) => can });
  const ida = await w.person('ida', { dollars: 60 });
  for (let i = 0; i < IDLE; i++) await signedLink(ida);
  // Until all of them are in, those that are in already stand aside. Otherwise the fault this is about would end the test before it begins.
  await until(
    'all of them to lie open',
    async () => {
      await sql`UPDATE links SET sent_at = now() + interval '1 hour' WHERE seen = 'open'`;
      return (await sql`SELECT 1 FROM links WHERE seen = 'open'`).length;
    },
    { good: (n) => n === IDLE },
  );
  // Whoever signed first went first: each has a block of its own.
  const blocks = (await sql<{ seen_block: bigint }[]>`SELECT seen_block FROM links ORDER BY signed_at`).map((l) => Number(l.seen_block));
  expect(blocks).toEqual([...new Set(blocks)].sort((a, b) => a - b));
  // From here on they lie there as after a day: looked at long ago, and with nothing to send.
  await sql`UPDATE links SET sent_at = now() - interval '1 day'`;
  await w.rounds();

  const [ada, ben] = [await w.person('ada', { dollars: 50 }), await w.person('ben')];
  const collected = await signedLink(ada, { amount: '12.34' });
  await isOpen(ada, collected.code);
  const { claim } = await w.ok(ben, call.LINK_READ, { at: { code: collected.code } });
  if (claim === null) throw new Error('it can’t be collected');
  await w.ok(ben, call.LINK_COLLECT, { at: { code: collected.code }, body: { signature: await signWith(collected.key, claim) } });
  await until('the collection to arrive', () => w.balance(ben), { good: (x) => x === usd(12.34) });

  const back = await signedLink(ada, { amount: '5' });
  await isOpen(ada, back.code);
  const { toSign } = await w.ok(ada, call.LINK_BACK_WORDS, { at: { code: back.code } });
  await w.ok(ada, call.LINK_TAKE_BACK, { at: { code: back.code }, body: await w.sign(ada, toSign) });
  await until('what was taken back to be there', () => w.balance(ada), { good: (x) => x === usd(37.66) });

  const over = await signedLink(ada, { amount: '7.77', openForDays: 1 });
  await isOpen(ada, over.code);
  await w.wait(86_401n);
  await until('what ran out to be back', () => w.balance(ada), { good: (x) => x === usd(37.66) });

  // Each of the three went in once and came out once, to the cent, and nobody else's money moved.
  await w.chain.finish();
  await w.rounds(3);
  const { vault } = w.app.network;
  const [wallet, other] = [ada.wallet.address, ben.wallet.address];
  expect(await w.chain.transfers(wallet, vault)).toEqual([usd(12.34), usd(5), usd(7.77)]);
  expect(await w.chain.transfers(vault, wallet)).toEqual([usd(5), usd(7.77)]);
  expect(await w.chain.transfers(vault, other)).toEqual([usd(12.34)]);
  expect(await w.chain.transfers(ida.wallet.address, vault)).toEqual(Array.from({ length: IDLE }, () => usd(1)));
  expect(await w.chain.transfers(vault, ida.wallet.address)).toEqual([]);
  expect((await sql`SELECT 1 FROM links WHERE seen = 'open' AND outcome IS NULL`).length).toBe(IDLE);
});
