import { HELD_CARD_END, HELD_CARD_MAKE, HELD_CARDS_LIST, TEST_NETWORKS, heldCardsSchema } from '@intafaced/personal-pay-contract';
import { endCardTypedData, heldCardTypedData, moreCardsAddress, payOnceAddress, walletCardId } from '@intafaced/personal-pay-vault';
import { getAddress, parseUnits, type Hex } from 'viem';
import { cmp } from '../../../base/dec.ts';
import type { HeldCards } from '../../../plug/rooms/card.ts';
import type { TillChoice } from '../../../plug/rooms/till.ts';
import type { CheckoutDeps } from '../checkout-deps.ts';
import { byOwner, cardSignature, type CardDeps } from './wallet.ts';

/** The cards beside the everyday one. What is signed is worked out here, never taken from the answer of a service. */
export function checkCards(view: HeldCards, wallet: string) {
  const owner = getAddress(wallet);
  const guard = moreCardsAddress(payOnceAddress(getAddress(view.token)));
  if (
    !TEST_NETWORKS[view.chainId] ||
    owner !== getAddress(view.owner) ||
    guard !== getAddress(view.guard) ||
    view.cards.some((one) => walletCardId(owner, one.slot as Hex) !== one.id)
  )
    throw new Error('The open wallet and these cards don’t match.');
  return { owner, guard, chainId: view.chainId };
}

export async function readCards(deps: CheckoutDeps): Promise<HeldCards> {
  const check = byOwner(deps);
  const answer = await deps.api().scopedRest('people-pay', HELD_CARDS_LIST.path, heldCardsSchema, { method: 'GET' });
  if (!answer.ok) throw new Error('Can’t read these cards. Try again in a moment.');
  checkCards(answer.data, check());
  return answer.data;
}

const alone = async <T>(deps: CardDeps, owner: string, work: () => Promise<T>): Promise<T> => {
  const result = await deps.alone(owner.toLowerCase(), work);
  if (!result) throw new Error('Finish the other request in your wallet first.');
  return result.done;
};

/** `slot` belongs to the form. Pressed again after an answer that never came, it finds the card that is there, and makes no second one. */
export async function makeOnce(deps: CardDeps, { slot, name, limit }: { slot: string; name: string; limit: string }): Promise<HeldCards> {
  const check = byOwner(deps);
  return alone(deps, check(), async () => {
    const now = await readCards(deps);
    if (now.cards.some((one) => one.slot === slot)) return now;
    const { owner, guard, chainId } = checkCards(now, check());
    const deadline = BigInt(now.time) + 240n;
    const terms = { owner, slot: slot as Hex, holder: owner, limit: parseUnits(limit, 6), version: 0n, deadline };
    const signature = await cardSignature(deps, check, heldCardTypedData({ chainId, guard }, terms));
    const answer = await deps.api().scopedRest('people-pay', HELD_CARD_MAKE.path, heldCardsSchema, {
      method: 'POST',
      body: { slot, name, limit, deadline: String(deadline), signature },
    });
    check();
    if (!answer.ok) {
      if (['personal_pay.frozen', 'personal_pay.freeze_unknown', 'personal_pay.too_many_open'].includes(answer.code ?? ''))
        throw new Error(answer.message);
      throw new Error('No answer yet. Press again: it makes one card only.');
    }
    checkCards(answer.data, owner);
    return answer.data;
  });
}

export async function endCard(deps: CardDeps, id: string): Promise<HeldCards> {
  const check = byOwner(deps);
  return alone(deps, check(), async () => {
    const now = await readCards(deps);
    const { owner, guard, chainId } = checkCards(now, check());
    const card = now.cards.find((one) => one.id === id);
    if (!card) throw new Error('This card isn’t here any more.');
    if (card.state !== 'ready' && card.state !== 'making') return now;
    const signature = await cardSignature(deps, check, endCardTypedData({ chainId, guard }, card.id as Hex));
    const answer = await deps
      .api()
      .scopedRest('people-pay', HELD_CARD_END.path.replace(':id', card.id), heldCardsSchema, { method: 'POST', body: { signature } });
    check();
    if (!answer.ok) throw new Error('No answer yet. Press again to end this card.');
    checkCards(answer.data, owner);
    return answer.data;
  });
}

/** Those that can pay this. One whose limit is too small isn't a way to pay. */
export async function moreChoices(deps: CheckoutDeps, amount: string): Promise<TillChoice[]> {
  const { cards } = await readCards(deps);
  return cards
    .filter((one) => one.state === 'ready' && cmp(one.limit, amount) >= 0)
    .map((one) => ({
      id: one.id,
      tail: one.id.slice(-4).toUpperCase(),
      name: one.name,
      wallet: true,
      once: true,
      upTo: one.limit,
      version: '1',
    }));
}
