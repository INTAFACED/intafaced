import { SHARED_CARDS_LEAVE_END } from '@intafaced/personal-pay-contract';
import { leaveTypedData, moreCardsAddress, payOnceAddress } from '@intafaced/personal-pay-vault';
import { getAddress, hashTypedData, maxUint256, recoverTypedDataAddress, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { expect, it } from 'vitest';
import { endLeave } from './more.ts';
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
