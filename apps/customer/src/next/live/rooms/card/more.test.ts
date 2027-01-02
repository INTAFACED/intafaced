import { SHARED_CARDS_LEAVE_END } from '@intafaced/personal-pay-contract';
import { leaveTypedData, moreCardsAddress, payOnceAddress, walletCardId } from '@intafaced/personal-pay-vault';
import { getAddress, hashTypedData, maxUint256, recoverTypedDataAddress, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { expect, it, vi } from 'vitest';
import type { CardAsk } from '../../../plug/rooms/card.ts';
import { answerAsk, endLeave } from './more.ts';
import type { CardDeps } from './wallet.ts';

// Catches: a wallet that signs to take a permission away, and gives one.
it('takes the permission of shared cards away with a signature for nothing, and signs nothing where none is left', async () => {
  const owner = privateKeyToAccount(generatePrivateKey());
  const token = getAddress(`0x${'a1'.repeat(20)}`);
  const guard = moreCardsAddress(payOnceAddress(token));
  let stays: object | undefined = { name: 'USD Coin', version: '2', number: '7' };
  const sent: { path: string; signature: Hex }[] = [];
  let signed = 0;
  const scopedRest = async (_: string, path: string, __: unknown, { body }: { body?: { signature: Hex } }) => {
    if (body) {
      sent.push({ path, ...body });
      stays = undefined;
    }
    return {
      ok: true,
      data: { owner: owner.address, chainId: 84_532, token, guard, time: '1', cards: [], lent: [], asks: [], leave: null, stays },
    };
  };
  const deps: CardDeps = {
    api: () => ({ scopedRest }) as never,
    address: { read: () => owner.address },
    userId: { read: () => 'me', watch: () => () => undefined },
    alone: async (_, work) => ({ done: await work() }),
    sign: async (asked) => {
      if (asked.kind !== 'typedData') throw new Error('only words are signed here');
      signed += 1;
      return { status: 'signed', signature: await owner.signTypedData(asked.typedData as Parameters<typeof owner.signTypedData>[0]) };
    },
    again: () => undefined,
    moved: () => undefined,
  };
  expect((await endLeave(deps)).stays).toBeUndefined();
  const dollars = { name: 'USD Coin', version: '2', chainId: 84_532, verifyingContract: token };
  const words = leaveTypedData(dollars, { owner: owner.address, guard, value: 0n, nonce: 7n, deadline: maxUint256 });
  expect(sent.map(({ path }) => path)).toEqual([SHARED_CARDS_LEAVE_END.path]);
  const by = { ...(words as Parameters<typeof hashTypedData>[0]), signature: sent[0]!.signature };
  expect(await recoverTypedDataAddress(by as Parameters<typeof recoverTypedDataAddress>[0])).toBe(owner.address);
  await endLeave(deps);
  expect(signed).toBe(1);
});

// Catches: "Your wallet couldn't sign." where the day's limit refused it, and a yes that is there already taken for one that the limit refuses (#23595).
it('a yes that the limit refuses names the limit, and one whose answer got lost can be given again', async () => {
  const owner = privateKeyToAccount(generatePrivateKey());
  const token = getAddress(`0x${'a1'.repeat(20)}`);
  const deadline = String(Math.floor(Date.now() / 1000) + 300);
  const [card, slot] = [walletCardId(owner.address, `0x${'1'.padStart(64, '0')}`), `0x${'1'.padStart(64, '0')}`];
  const ask = {
    ...{
      id: 'a1',
      card,
      name: 'Groceries',
      who: 'rio',
      payee: 'Warung',
      title: 'Coffee',
      amount: '5',
      payment: `0x${'2'.padStart(64, '0')}`,
    },
    ...{ to: `0x${'b2'.repeat(20)}`, deadline, until: '2027-01-01T10:05:00.000Z', askedAt: '2027-01-01T10:00:00.000Z' },
  } as CardAsk;
  const view = {
    ...{ owner: owner.address, chainId: 84_532, token, guard: moreCardsAddress(payOnceAddress(token)), time: '1', lent: [], leave: null },
    ...{ cards: [{ id: card, slot, sharedWith: 'rio' }], asks: [ask] },
  };
  const ward = { offSince: null, day: '200', start: '200', most: null, left: '0', frees: [], next: null };
  let signs = false,
    counted: object[] = [],
    answers = true;
  const [handed, again] = [vi.fn(), vi.fn()];
  const scopedRest = async (to: string, _: string, __: unknown, { body }: { body?: object } = {}) => {
    if (to === 'money') return { ok: true, data: { ward, signed: counted } };
    if (body) handed(body);
    return body && !answers ? { ok: false, code: null, message: '' } : { ok: true, data: view };
  };
  const deps: CardDeps = {
    api: () => ({ scopedRest }) as never,
    address: { read: () => owner.address },
    userId: { read: () => 'me', watch: () => () => undefined },
    alone: async (_, work) => ({ done: await work() }),
    sign: async () =>
      signs
        ? { status: 'signed', signature: `0x${'11'.repeat(65)}` }
        : { status: 'failed', reason: 'wallet_error', message: 'The wallet returned no signature.' },
    again,
    moved: () => undefined,
  };
  const signed = new Set<string>(),
    yes = () => answerAsk(deps, ask, true, signed);
  await expect(yes()).rejects.toThrow('Your limit lets nothing more go now.');
  expect(again).toHaveBeenCalledWith('next-people-pay:me');
  expect([handed.mock.calls.length, signed.size]).toEqual([0, 0]);
  // It counts already: the limit isn't what is in the way.
  counted = [{ to: ask.to, amount: '5', diesAt: new Date(Number(deadline) * 1000).toISOString() }];
  await expect(yes()).rejects.toThrow('Your wallet couldn’t sign.');
  expect(signed.has(ask.id)).toBe(true);
  [signs, answers, counted] = [true, false, []];
  signed.clear();
  await expect(yes()).rejects.toThrow('No response yet. Press again: it pays once.');
  expect(signed.has(ask.id)).toBe(true);
  answers = true;
  await yes();
  expect(handed).toHaveBeenCalledTimes(2);
});
