import { WALLET_CARD_CHANGE, WALLET_CARD_READ, type WalletCardView } from '@intafaced/personal-pay-contract';
import { WALLET_CARD_SLOT, cardTermsTypedData, payOnceAddress, walletCardAddress, walletCardId } from '@intafaced/personal-pay-vault';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getAddress } from 'viem';
import { until, World, type Human } from './support/world.js';

let w: World;
beforeAll(async () => {
  w = await World.create(2);
  await w.start();
});
afterAll(async () => w?.stop());

async function signed(who: Human, view: WalletCardView, frozen: boolean) {
  const guard = walletCardAddress(payOnceAddress(getAddress(view.token)));
  const owner = who.wallet.address;
  expect(getAddress(view.guard)).toBe(guard);
  expect(view.cardId).toBe(walletCardId(owner, WALLET_CARD_SLOT));
  const version = BigInt(view.current?.version ?? '0');
  const deadline = BigInt(view.time) + 240n;
  const terms = { owner, signer: owner, slot: WALLET_CARD_SLOT, perPayment: 5_000_001n, perDay: 8_000_000n, frozen, version, deadline };
  const data = cardTermsTypedData({ chainId: view.chainId, guard }, terms);
  const signature = await who.wallet.signTypedData({ ...data, domain: { ...data.domain, chainId: BigInt(view.chainId) }, message: terms });
  return { perPayment: '5.000001', perDay: '8', frozen, version: String(version), deadline: String(deadline), signature };
}

it('the same owner-signed card comes back once, stops in an account freeze and cannot be reopened through it', async () => {
  const net = w.app.network;
  // Only practice money puts this one there, so it is never among those that the service puts on any network.
  for (const all of [net.contracts(), net.contracts(true)]) expect(all.some(({ at }) => at === net.card)).toBe(false);
  const me = await w.person('June');
  const other = await w.person('May');
  const read = () => w.ok(me, WALLET_CARD_READ, {});
  const finish = async (version: string) =>
    until(
      'the final card change',
      async () => {
        await w.chain.finish();
        await w.rounds();
        return read();
      },
      { good: (v) => !v.pending && v.current?.version === version },
    );
  await until(
    'the card contract',
    async () => {
      await w.chain.finish();
      await w.rounds();
      return (await w.ask(me, WALLET_CARD_READ)).status;
    },
    { good: (status) => status === 200 },
  );
  const empty = await read();
  expect(empty.current).toBeNull();
  const body = await signed(me, empty, false);
  expect(await w.no(other, WALLET_CARD_CHANGE, { body })).toBe('400 personal_pay.signature_wrong');
  expect(await w.no(me, WALLET_CARD_CHANGE, { body: { ...body, perDay: '9' } })).toBe('400 personal_pay.signature_wrong');
  await Promise.all([1, 2].map(() => w.ok(me, WALLET_CARD_CHANGE, { body })));
  // No chain.finish here. A freshly issued card can be stopped before its block is final.
  const made = await until(
    'the newest card',
    async () => {
      await w.rounds();
      return read();
    },
    { good: (v) => !v.pending && v.current?.version === '1' },
  );
  expect(made.current).toMatchObject({ perPayment: '5.000001', perDay: '8', frozen: false, spent: '0' });
  expect((await w.ok(other, WALLET_CARD_READ, {})).current).toBeNull();
  w.frozen.add(me.id);
  await w.ok(me, WALLET_CARD_CHANGE, { body: await signed(me, made, true) });
  const stopped = await until(
    'freeze without finality',
    async () => {
      await w.rounds();
      return read();
    },
    { good: (v) => !v.pending && v.current?.version === '2' },
  );
  expect(stopped.current?.frozen).toBe(true);
  const open = await signed(me, stopped, false);
  expect(await w.no(me, WALLET_CARD_CHANGE, { body: open })).toBe('409 personal_pay.frozen');
  w.frozen.delete(me.id);
  await w.ok(me, WALLET_CARD_CHANGE, { body: await signed(me, stopped, false) });
  expect((await finish('3')).current?.frozen).toBe(false);
  expect(await w.no(me, WALLET_CARD_CHANGE, { body })).toBe('409 personal_pay.card_changed');
});
