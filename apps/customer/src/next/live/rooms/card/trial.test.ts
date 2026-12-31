import { expect, it, vi } from 'vitest';
import { createCard } from './index.ts';
import type { CheckoutDeps } from '../checkout-deps.ts';
import { explainNotices } from './notices.ts';
import { bookBill, cafeBill } from './try.ts';

function terminal(replies: unknown[]) {
  const moved = vi.fn();
  const call = vi.fn().mockImplementation(async () => ({ ok: true, data: replies.shift() }));
  const deps = {
    userId: { read: () => 'one', watch: vi.fn() },
    address: { read: () => null },
    api: vi.fn().mockReturnValue({ call }),
    moved,
    again: vi.fn(),
    alone: async <T>(_user: string, work: () => Promise<T>) => ({ done: await work() }),
  } satisfies CheckoutDeps;
  return { card: createCard(deps), moved, call, deps };
}
it('opens the same first card on both screens with only a bank sign-in', async () => {
  const programme = { simulated: true, id: 'card-sim' };
  const open = async () => {
    const { card, call } = terminal([programme, [], programme, { id: 'first' }]);
    expect(await card.first()).toBe('first');
    const id: unknown = call.mock.calls.at(-1)?.[1]?.cardId;
    expect(id).toEqual(expect.any(String));
    return id;
  };
  expect(await open()).toEqual(await open());
});
it('explains a refusal and uses the same receipt for a later try', async () => {
  const terms = cafeBill('one', 'first');
  const bill = { ...terms, seller: true, mine: true, cardId: 'first' };
  const ready = { ready: true };
  const refused = { ...bill, state: 'declined' };
  const { card, moved } = terminal([ready, { ...bill, state: 'open' }, refused, ready, refused, { ...bill, state: 'paid' }]);
  await expect(card.tryOut('first')).rejects.toThrow(/declined/i);
  expect(moved).toHaveBeenCalledTimes(1);
  await card.tryOut('first');
  expect(moved).toHaveBeenCalledTimes(2);
});
it('uses the recorded reason for a refusal, including the last row of a page', () => {
  const row = {
    id: 'a',
    purchase: 'p',
    kind: 'advice',
    approved: false,
    reason: 'bank.card_limit_exceeded',
    received: true,
    review: '0',
    held: '0',
    charged: '0',
    minor: '450',
    returned: '0',
    disputed: '0',
    deadline: '0',
    at: '1',
    merchant: null,
  };
  expect(explainNotices([row], false)[0]?.repair).toBe('limit');
  const ask = { ...row, kind: 'ask', reason: 'bank.card_frozen' };
  expect(explainNotices([ask], false)[0]?.description).toMatch(/was frozen/);
  const old = { ...ask, reason: 'bank.card_not_active' };
  expect(explainNotices([old], true)[0]?.description).toBe(explainNotices([old], false)[0]?.description);
  for (const [kind, state] of [
    ['refund', 'returned'],
    ['won', 'won'],
    ['advice', 'review'],
  ] as const) {
    const reviewed = { ...row, kind, approved: true, reason: null, review: '10' };
    const shown = explainNotices([reviewed], false)[0];
    expect(shown?.state).toBe(state);
    expect(shown?.description).toMatch(/review/i);
    expect(shown?.description).not.toMatch(/different amount/i);
  }
});

it('a second card opens the same settled receipt without charging again', async () => {
  const paid = { ...cafeBill('one'), seller: true, mine: true, cardId: 'first', state: 'paid' };
  const { card, call, moved } = terminal([{ ready: true }, paid]);
  await card.tryOut('other');
  expect(call).toHaveBeenCalledTimes(2);
  expect(moved).toHaveBeenCalledTimes(1);
});

it('quotes the shop and price that the same account then pays', async () => {
  const terms = cafeBill('one');
  const receipt = { ...terms, seller: true, mine: true, cardId: 'first' };
  const { card, call } = terminal([{ ready: true }, { ...receipt, state: 'open' }, { ...receipt, state: 'paid' }]);
  const shown = card.trial();
  expect(shown).toEqual({ shop: 'Corner Cafe', minor: '450' });
  expect(call).not.toHaveBeenCalled();
  await card.tryOut('first');
  expect(call.mock.calls[1]?.[1]).toMatchObject(shown);
  expect(call.mock.calls[2]?.[1]).toMatchObject({ ...shown, cardId: 'first' });
});

it('shows only the signed-in owner’s approvals and distinguishes unread from none', () => {
  const { deps } = terminal([]);
  const one = { id: '7', to: 'Cafe', amount: '11.70', since: '2026-12-31T00:00:00.000Z' };
  let owner = 'ada';
  const known = { data: [{ approved: [one] }], failure: null, at: 1 };
  const empty = { data: [], failure: null, at: 2 };
  const missing = { data: null, failure: { message: 'offline' }, at: 3 };
  const read = vi.fn().mockImplementation((key: string) => ({
    read: () => (key === 'card:approved:ada' ? known : key === 'card:approved:bob' ? missing : empty),
    watch: () => () => {},
  }));
  const { approved } = createCard({ ...deps, userId: { read: () => owner, watch: vi.fn() }, read });
  expect(approved.read()).toMatchObject({ is: 'known', value: [one] });
  owner = 'bob';
  expect(approved.read()).toMatchObject({ is: 'unknown' });
  owner = 'eve';
  expect(approved.read()).toMatchObject({ is: 'known', value: [] });
});

it('keeps collection apart from samples and uses the existing till for a metal purchase', async () => {
  const terms = cafeBill('one', 'metal/card');
  const { card, call } = terminal([
    { state: 'delivered', simulated: true, left: 2 },
    { ready: true },
    { ...terms, seller: true, state: 'open' },
    { ...terms, cardId: 'card', mine: true, state: 'paid' },
  ]);
  expect(await card.collection!('card', 'metalRead')).toEqual({ state: 'delivered', left: 2 });
  await card.tryOut('card', 'metal');
  expect(call.mock.calls.at(-1)?.[1]).toEqual({ ...terms, cardId: 'card', medium: 'metal' });
});

it('pays one exact pass and returns it to the original card even when another is selected', async () => {
  const terms = bookBill('one');
  const open = { ...terms, seller: true, state: 'open' };
  const paid = { ...open, cardId: 'original', mine: true, state: 'paid' };
  const ready = { ready: true };
  const { card, call } = terminal([ready, open, ready, open, paid, ready, paid, ready, paid, { ...paid, state: 'refunded' }]);
  expect((await card.shopPass!('original', 'open')).state).toBe('open');
  expect(call).toHaveBeenCalledTimes(2);
  expect((await card.shopPass!('original', 'pay')).state).toBe('paid');
  expect(call.mock.calls.at(-1)?.[1]).toEqual({ ...terms, cardId: 'original', medium: 'pass' });
  expect((await card.shopPass!('other', 'pay')).state).toBe('paid');
  expect(call).toHaveBeenCalledTimes(7);
  expect((await card.shopPass!('other', 'back')).state).toBe('refunded');
  expect(call.mock.calls.at(-1)?.[1]).toEqual({ ...terms, cardId: 'original', medium: 'passReturn' });
});

it('will not pay a changed price or a different seller', async () => {
  const terms = bookBill('one');
  for (const change of [{ minor: '1266', seller: true }, { seller: false }]) {
    const { card, call } = terminal([{ ready: true }, { ...terms, state: 'open', ...change }]);
    await expect(card.shopPass!('original', 'pay')).rejects.toThrow();
    expect(call).toHaveBeenCalledTimes(2);
  }
});
