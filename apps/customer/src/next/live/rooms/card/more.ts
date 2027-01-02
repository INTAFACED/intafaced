import { openSchema } from '@intafaced/money-contract/schemas';
import {
  CARD_ASK_ANSWER,
  HELD_CARD_END,
  HELD_CARD_MAKE,
  HELD_CARD_SHARE,
  HELD_CARDS_LIST,
  PEOPLE_WALLET,
  SHARED_CARDS_LEAVE_END,
  TEST_NETWORKS,
  heldCardsSchema,
  handleSchema,
} from '@intafaced/personal-pay-contract';
import {
  SHARED_LEAVE,
  approveCardTypedData,
  endCardTypedData,
  heldCardTypedData,
  leaveTypedData,
  moreCardsAddress,
  payOnceAddress,
  walletCardId,
} from '@intafaced/personal-pay-vault';
import { getAddress, maxUint256, parseUnits, type Hex } from 'viem';
import { cmp } from '../../../base/dec.ts';
import type { CardAsk, HeldCards, Sharer } from '../../../plug/rooms/card.ts';
import type { TillChoice } from '../../../plug/rooms/till.ts';
import { wardSays } from '../../pay/limit-says.ts';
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
      throw new Error('No response yet. Press again: it makes one card only.');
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
    // The word that ends a shared one is kept since it was made, so nothing has to be signed again.
    const signature =
      card.sharedWith === null ? await cardSignature(deps, check, endCardTypedData({ chainId, guard }, card.id as Hex)) : undefined;
    const answer = await deps.api().scopedRest('people-pay', HELD_CARD_END.path.replace(':id', card.id), heldCardsSchema, {
      method: 'POST',
      body: signature ? { signature } : {},
    });
    check();
    if (!answer.ok) throw new Error('No response yet. Press again to end this card.');
    checkCards(answer.data, owner);
    return answer.data;
  });
}

/** The wallet's own dollars still let shared cards take them, and none is open. Signed for nothing and with the number that is next, so it can only take that away. */
export async function endLeave(deps: CardDeps): Promise<HeldCards> {
  const check = byOwner(deps);
  return alone(deps, check(), async () => {
    const now = await readCards(deps);
    const { owner, guard } = checkCards(now, check());
    if (!now.stays) return now;
    const signature = await cardSignature(
      deps,
      check,
      leaveTypedData(dollarsOf(now, now.stays), { owner, guard, value: 0n, nonce: BigInt(now.stays.number), deadline: maxUint256 }),
    );
    const answer = await deps
      .api()
      .scopedRest('people-pay', SHARED_CARDS_LEAVE_END.path, heldCardsSchema, { method: 'POST', body: { signature } });
    check();
    if (!answer.ok) throw new Error('No response yet. Press again to remove it.');
    checkCards(answer.data, owner);
    return answer.data;
  });
}
const dollarsOf = (now: HeldCards, { name, version }: { name: string; version: string }) => ({
  ...{ name, version, chainId: now.chainId },
  verifyingContract: getAddress(now.token),
});

/** Only who they typed. Whoever it is now is shown before anything is signed. */
export async function findSharer(deps: CheckoutDeps, name: string): Promise<Sharer> {
  const check = byOwner(deps);
  const typed = handleSchema.safeParse(name.trim().replace(/^@/, '').toLowerCase());
  if (!typed.success) throw new Error('Check the name.');
  const path = PEOPLE_WALLET.path.replace(':handle', encodeURIComponent(typed.data));
  const answer = await deps.api().scopedRest('people-pay', path, PEOPLE_WALLET.output, { method: 'GET' });
  check();
  if (answer.ok) return answer.data;
  if (answer.code === 'personal_pay.nobody') throw new Error('No one found with that name. They switch it on in their account.');
  const known = ['yourself', 'they_have_no_wallet', 'lookups_used_up'].some((why) => answer.code === `personal_pay.${why}`);
  throw new Error(known ? answer.message : 'Can’t look up this name right now. Try again in a moment.');
}

/** So often, while the network still takes back what an earlier card was allowed. */
const TRIES = 6;
const SAID = ['frozen', 'freeze_unknown', 'too_many_open', 'nobody', 'yourself', 'they_have_no_wallet', 'name_changed', 'lookups_used_up'];
/** Signed at once: the card, the word that ends it later, and with the first one the leave in the dollars themselves and what takes that back. */
export async function shareCard(
  deps: CardDeps,
  { slot, name, limit, to }: { slot: string; name: string; limit: string; to: Sharer },
): Promise<HeldCards> {
  const check = byOwner(deps);
  return alone(deps, check(), async () => {
    for (let i = 1; ; i++) {
      const now = await readCards(deps);
      if (now.cards.some((one) => one.slot === slot)) return now;
      const { owner, guard, chainId } = checkCards(now, check());
      const deadline = BigInt(now.time) + 240n;
      const at = { chainId, guard };
      const terms = { owner, slot: slot as Hex, holder: getAddress(to.address), limit: parseUnits(limit, 6), version: 0n, deadline };
      const signature = await cardSignature(deps, check, heldCardTypedData(at, terms));
      const end = await cardSignature(deps, check, endCardTypedData(at, walletCardId(owner, terms.slot)));
      const { leave } = now;
      const word = (value: bigint, later: bigint, until: bigint) => {
        const nonce = BigInt(leave!.number) + later;
        return cardSignature(deps, check, leaveTypedData(dollarsOf(now, leave!), { owner, guard, value, nonce, deadline: until }));
      };
      const allows = leave && {
        signature: await word(SHARED_LEAVE, 0n, deadline),
        off: await word(0n, 1n, maxUint256),
        deadline: String(deadline),
      };
      const answer = await deps.api().scopedRest('people-pay', HELD_CARD_SHARE.path, heldCardsSchema, {
        method: 'POST',
        body: {
          ...{ slot, name, limit, deadline: String(deadline), signature, end, with: to.handle, wallet: to.address },
          ...(to.changed && { sawChange: to.changed.sawChange }),
          ...(allows && { leave: allows }),
        },
      });
      check();
      if (answer.ok) {
        checkCards(answer.data, owner);
        return answer.data;
      }
      if (SAID.some((why) => answer.code === `personal_pay.${why}`)) throw new Error(answer.message);
      const isSoon = answer.code === 'personal_pay.leave_needed' || answer.code === 'personal_pay.network_unseen';
      if (!isSoon || i >= TRIES) throw new Error('No response yet. Press again: it makes one card only.');
      await new Promise<void>((done) => setTimeout(done, 2_500));
      check();
    }
  });
}

/**
 * `signed`: the payments that this page has a yes of theirs to. Such a yes counts in their day already, so it can be handed in again however little is left.
 * The limit is never judged before the wallet signs: whoever signs has the last word, and is asked why only after a no.
 */
export async function answerAsk(deps: CardDeps, ask: CardAsk, yes: boolean, signed: Set<string>): Promise<HeldCards> {
  const check = byOwner(deps);
  const limit = async (): Promise<string | null> => {
    if (signed.has(ask.id)) return null;
    const now = await deps.api().scopedRest('money', '/v1/open', openSchema);
    check();
    if (!now.ok) return null;
    // Only the answer of whoever signs got lost: the yes is there, and another press brings the same one.
    const ends = Number(ask.deadline) * 1000,
      is = (one: (typeof now.data.signed)[number]) =>
        one.to.toLowerCase() === ask.to.toLowerCase() && cmp(one.amount, ask.amount) === 0 && Date.parse(one.diesAt) === ends;
    if (now.data.signed.some(is)) {
      signed.add(ask.id);
      return null;
    }
    const says = wardSays(now.data.ward, ask.amount);
    // What the page says of the limit is older than this. `keyOf` in live/pay.
    if (says !== null) deps.again(`next-people-pay:${deps.userId.read()}`);
    return says;
  };
  return alone(deps, check(), async () => {
    const now = await readCards(deps);
    const { owner, guard, chainId } = checkCards(now, check());
    const there = now.asks.find((one) => one.id === ask.id);
    if (!there) throw new Error('This isn’t open any more.');
    const same = (['card', 'payment', 'to', 'amount', 'deadline', 'payee', 'who'] as const).every((part) => there[part] === ask[part]);
    if (!same || !now.cards.some((one) => one.id === ask.card && one.sharedWith === ask.who))
      throw new Error('This changed. Check it again.');
    const pays = {
      ...{ cardId: ask.card as Hex, paymentId: ask.payment as Hex, to: getAddress(ask.to) },
      ...{ amount: parseUnits(ask.amount, 6), deadline: BigInt(ask.deadline) },
    };
    const signature = yes ? await cardSignature(deps, check, approveCardTypedData({ chainId, guard }, pays), limit) : null;
    if (yes) signed.add(ask.id);
    const answer = await deps.api().scopedRest('people-pay', CARD_ASK_ANSWER.path.replace(':id', ask.id), heldCardsSchema, {
      method: 'POST',
      body: signature === null ? { yes: false } : { yes: true, signature },
    });
    check();
    if (!answer.ok) {
      const known = ['not_enough', 'over', 'over_day', 'wallet_off', 'card_over', 'frozen', 'stopped'].some(
        (why) => answer.code === `personal_pay.${why}`,
      );
      throw new Error(known ? answer.message : 'No response yet. Press again: it pays once.');
    }
    checkCards(answer.data, owner);
    deps.moved();
    return answer.data;
  });
}

/** Those that can pay this. A single-use one whose limit is too small isn't a way to pay. Above what a shared one pays by itself its owner is asked. */
export async function moreChoices(deps: CheckoutDeps, amount: string): Promise<TillChoice[]> {
  const { cards, lent } = await readCards(deps);
  const own = cards
    .filter((one) => one.state === 'ready' && one.sharedWith === null && cmp(one.limit, amount) >= 0)
    .map((one) => ({
      id: one.id,
      tail: one.id.slice(-4).toUpperCase(),
      name: one.name,
      wallet: true,
      once: true,
      upTo: one.limit,
      version: '1',
    }));
  const others = lent
    .filter((one) => one.state === 'ready')
    .map((one) => ({
      id: one.id,
      tail: one.id.slice(-4).toUpperCase(),
      name: one.name,
      wallet: true,
      version: '1',
      shared: { by: one.of, left: one.left ?? '0' },
      // Above what is left its owner answers instead.
      confirm: one.quick !== undefined && cmp(one.left ?? '0', amount) >= 0 && cmp(one.quick, amount) < 0,
    }));
  return [...own, ...others];
}
