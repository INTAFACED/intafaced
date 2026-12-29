import { expect, it, vi } from 'vitest';
import { saidSchema, type SayFacts, type SayRead } from '@intafaced/contracts/trade-say-procedures';
import { sayReader, SayReader, type SayAsk, type SayUses } from './reader.js';

const FACTS: SayFacts = {
  now: '2026-12-27 17:00',
  markets: [{ market: 'ETH', price: '1580' }],
  money: { all: '640', trading: '640', free: '410' },
  trades: [],
  coins: [],
  orders: [],
  ended: [],
};
const NOTHING: SayRead = { kind: 'nothing', orders: [], say: '', replies: [], aside: [] };
/** What reads the sentence, and beside it one that sees no second meaning. */
const reader = (reads: (ask: SayAsk) => Promise<SayRead>, left = true) => {
  const model = async (ask: SayAsk): Promise<unknown> => (ask.shape === saidSchema ? reads(ask) : { meanings: [] });
  const uses: SayUses = { take: async () => left };
  return new SayReader({ model, uses, perDay: 5, now: () => new Date(0) });
};

// Catches: the id of the person going out to the model with their sentence; the shape of the facts has no field for it, and the ask is plain text.
it('sends the sentence and the account, and never whose they are', async () => {
  const model = vi.fn<(ask: SayAsk) => Promise<SayRead>>(async () => NOTHING);
  await reader(model).read('user-7f3a', 'nice day today', FACTS);
  const asked = JSON.stringify(model.mock.calls);
  expect(asked).toContain('nice day today');
  expect(asked).not.toContain('user-7f3a');
});

// Catches: a person without a sentence left being read all the same, which costs the owner money without an end.
it('asks nobody once the day is used up', async () => {
  const model = vi.fn(async () => NOTHING);
  await expect(reader(model, false).read('one', 'buy eth', FACTS)).rejects.toMatchObject({ code: 'trade.say_day_limit' });
  expect(model).not.toHaveBeenCalled();
});

// Catches: half an answer, or one in another shape, taken for an order; what the model sends is checked by nobody before this.
it.each([
  ['no answer', () => Promise.reject(new Error('late'))],
  ['another shape', async () => JSON.parse('{"kind":"order","orders":[{"do":"send all of it"}],"say":"","replies":[],"aside":[]}')],
])('gives nothing on %s', async (_, model) => {
  await expect(reader(model).read('one', 'buy eth', FACTS)).rejects.toMatchObject({ code: 'trade.say_unavailable' });
});

// Catches: one reading of two passed on as if both said so, which is how an order that nobody meant stands ready.
it('gives nothing where only one of its two readings came', async () => {
  let asked = 0;
  const half = async () => (asked++ ? Promise.reject(new Error('late')) : NOTHING);
  await expect(reader(half).read('one', 'buy eth', FACTS)).rejects.toMatchObject({ code: 'trade.say_unavailable' });
  expect(asked).toBe(2);
  await expect(reader(async () => NOTHING).read('one', 'buy eth', FACTS)).resolves.toEqual({ reads: [NOTHING, NOTHING], meanings: [] });
});

// Catches: a key without a limit for a person and a day, which would let one person spend without an end; and a key sent in the clear.
it('reads nothing until the owner has set the address, the key and the limit', () => {
  const uses: SayUses = { take: async () => true },
    rest = { url: 'https://model.invalid/messages', model: 'some-model', header: '', timeoutMs: 1000 };
  expect(sayReader({ ...rest, key: '', perDay: '50' }, uses)).toBeNull();
  expect(sayReader({ ...rest, key: 'made-up', perDay: '' }, uses)).toBeNull();
  expect(sayReader({ ...rest, key: 'made-up', perDay: '0' }, uses)).toBeNull();
  expect(sayReader({ ...rest, key: 'made-up', perDay: '50', url: '' }, uses)).toBeNull();
  expect(sayReader({ ...rest, key: 'made-up', perDay: '50', url: 'http://model.invalid/messages' }, uses)).toBeNull();
  expect(sayReader({ ...rest, key: 'made-up', perDay: '50' }, uses)).not.toBeNull();
});
