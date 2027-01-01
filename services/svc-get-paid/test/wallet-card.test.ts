import { randomUUID } from 'node:crypto';
import * as call from '@intafaced/get-paid-contract';
import {
  DEPLOYER,
  WALLET_CARD_SLOT,
  cardPaymentTypedData,
  cardTermsTypedData,
  configureCardCall,
  payOnceAddress,
  payOnceDeployment,
  purposeOf,
  spendCall,
  spendId,
  spendTypedData,
  walletCardAddress,
  walletCardDeployment,
  walletCardId,
  walletCardProof,
} from '@intafaced/personal-pay-vault';
import type { SpendDoor } from '@intafaced/personal-pay-contract/spend-door';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { getAddress, parseUnits } from 'viem';
import { USD } from './support/chain.js';
import { until, World } from './support/world.js';
import { signWith } from './practice-town/people.js';

let w: World;
const pay = payOnceAddress(USD);
const guard = walletCardAddress(pay);
beforeAll(async () => {
  w = await World.create({ town: false });
  await w.start();
  await w.chain.stranger(DEPLOYER, payOnceDeployment(USD));
  await w.chain.stranger(DEPLOYER, walletCardDeployment(pay));
  await w.finish();
});
afterAll(async () => w?.stop());

it('the wallet card, wallet and till share a single sale and an unused hold expires even after a lost answer', async () => {
  const seller = await w.person('shopper');
  const buyer = await w.person('buyer', 100);
  const rival = await w.stranger(100);
  const payer = buyer.wallet.address;
  const partner = seller.wallet.address;
  const { chainId } = w.app.network.at;
  const at = { chainId, guard };
  const cardId = walletCardId(payer, WALLET_CARD_SLOT);
  const cardTerms = {
    owner: payer,
    signer: payer,
    version: 0n,
    slot: WALLET_CARD_SLOT,
    deadline: (await w.chain.read.getBlock()).timestamp + 600n,
    perPayment: 10_000_000n,
    perDay: 20_000_000n,
    frozen: false,
  };
  const create = cardTermsTypedData(at, cardTerms);
  const signature = await buyer.wallet.signTypedData({
    ...create,
    domain: { ...create.domain, chainId: BigInt(chainId) },
    message: cardTerms,
  });
  await w.chain.stranger(guard, configureCardCall(cardTerms, signature));
  await w.rounds();
  const { code } = await w.offer(seller, { kind: 'sale', title: 'Coffee', amount: '1.23' });
  const params = { code };
  const page = () => w.ok(null, call.PAGE_READ, { params });
  const shown = await page();
  const early = randomUUID();
  const held = await w.ok(rival, call.OPEN_BUYS_CREATE, { params, body: { id: early, wallet: rival.wallet.address, name: '@rival' } });
  let answerLost = false;
  let before = 0n;
  // Stand in only for the offer handoff between services. The token, both contracts,
  // gateway records, identity, database, observers and receipt are the real ones.
  Object.assign(w.app, {
    spends: {
      offer: async (r: Parameters<SpendDoor['offer']>[0]) => {
        if (answerLost) throw new Error('unanswered');
        before = BigInt(Date.parse(r.signBefore!) / 1000);
        const payment = spendId(
          { chainId, pay },
          { payer, partner, guard, amount: parseUnits(r.amount, 6), ours: 0n, purpose: purposeOf(r.id, r.agreed), until: 0n },
        );
        return {
          payer: payer.toLowerCase(),
          partner: partner.toLowerCase(),
          payment,
          chainId,
          contract: pay,
          spend: { amount: r.amount, signBefore: r.signBefore, agreed: r.agreed },
        };
      },
    },
  });
  const ask = { params, body: { amount: '1.23', partner, version: '1' } };
  const reserve = () => w.ok(buyer, call.WALLET_CARD_BUY, ask);
  const [first, again] = await Promise.all([reserve(), reserve()]);
  expect(first).toEqual(again);
  expect((await page()).shut).toBe('busy');
  const [purchase] = (await w.ok(buyer, call.MORNING_READ)).buys;
  expect(purchase?.code).toBe(code);
  expect(purchase?.can).not.toContain('stop');
  expect(await w.no(buyer, call.BUY_STOP, { params: { id: purchase?.id ?? '' }, body: {} })).toBe('409 get_paid.over');
  expect(await w.no(rival, call.OPEN_BUY_SIGN, { params: { id: early }, body: await w.signed(rival.wallet, held.toSign) })).toBe(
    '409 get_paid.over',
  );
  const agreed = call.walletCardSaleWords(shown, partner);
  const amount = 1_230_000n;
  const terms = { payer, partner, guard, amount, ours: 0n, purpose: purposeOf(first.id, agreed), until: 0n };
  const paymentId = spendId({ chainId, pay }, terms);
  const instruction = { cardId, version: 1n, paymentId, to: getAddress(partner), amount, deadline: before };
  const data = cardPaymentTypedData(at, instruction);
  const proof = walletCardProof(
    instruction,
    await buyer.wallet.signTypedData({ ...data, domain: { ...data.domain, chainId: BigInt(chainId) }, message: instruction }),
  );
  const signed = await signWith(buyer.wallet, spendTypedData(w.app.network.domain, pay, { terms, validBefore: before }));
  const send = () => w.chain.stranger(pay, spendCall(terms, { signature: signed, validBefore: before, proof }));
  await send();
  await expect(send()).rejects.toThrow();
  await w.finish();
  const receipt = await until('the till to see the final receipt', () => w.ok(seller, call.SALE_READ, { params }), {
    good: (s) => s.came.some((c) => c.final),
  });
  expect(receipt.came).toMatchObject([{ amount: '1.23', final: true, stray: false }]);
  expect(await reserve()).toEqual({ state: 'paid', id: first.id });
  expect(await w.balance(buyer)).toBe(98_770_000n);
  expect(await w.balance(seller)).toBe(amount);

  const next = await w.offer(seller, { kind: 'sale', title: 'More coffee', amount: '1.23' });
  const nextParams = { code: next.code };
  answerLost = true;
  expect(await w.no(buyer, call.WALLET_CARD_BUY, { ...ask, params: nextParams })).toBe('503 get_paid.network_unseen');
  const read = () => w.ok(null, call.PAGE_READ, { params: nextParams });
  expect((await read()).shut).toBe('busy');
  await w.wait(181n);
  await w.finish();
  await until('an unused authorization to expire', read, { good: (s) => s.shut === null });
  expect(await w.balance(seller)).toBe(amount);
});
