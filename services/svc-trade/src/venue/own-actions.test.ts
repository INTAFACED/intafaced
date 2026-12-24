import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { venueOwnActionsSchema } from '@intafaced/contracts/trade-venue-own-actions-procedures';
import { venueClientOrderId, type PreparedVenueAction, type VenueIntent, type VenueSubmitOutcome } from '@intafaced/venue-contracts';
import { readOwnActions } from './own-actions.js';
import { InMemoryPreparedActionStore } from './prepared-action-store.js';

const VENUE = 'test-venue-sim';
const ME = 'person-1';
const OWNER = '0x00000000000000000000000000000000000000a1';
const account = { venueId: VENUE, owner: OWNER, subAccount: null };
const at = (minute: number) => new Date(Date.UTC(2026, 11, 24, 12, minute));
const legs = (...told: boolean[]): VenueSubmitOutcome => ({
  definite: true,
  accepted: true,
  venueRef: null,
  order: null,
  asOf: at(0),
  legs: told.map((accepted) =>
    accepted
      ? { definite: true, accepted, venueRef: '1', order: null, asOf: at(0) }
      : { definite: true, accepted, refusal: { venueId: VENUE, code: 'venue_rejected', detail: 'Too far away.' }, asOf: at(0) },
  ),
});
const YES: VenueSubmitOutcome = { definite: true, accepted: true, venueRef: '1', order: null, asOf: at(0) };
const order = (key: string, more: object = {}) =>
  ({
    kind: 'place_order',
    symbol: 'BTC-PERP',
    side: 'buy',
    type: 'market',
    amount: parseAmount('0.123456789012345678'),
    price: parseAmount('60000'),
    timeInForce: 'IOC',
    reduceOnly: false,
    clientOrderKey: `order:${OWNER}:${key}`,
    builderFee: null,
    ...more,
  }) as const;

async function book() {
  const store = new InMemoryPreparedActionStore();
  let nonce = 0;
  const signed = async (minute: number, intent: VenueIntent, outcome: VenueSubmitOutcome | null = YES, who = ME, owner = OWNER) => {
    nonce += 1;
    const key = `order:${who}:${nonce}`;
    const prepared: PreparedVenueAction = {
      venueId: VENUE,
      account: { ...account, owner },
      signer: { role: 'agent', address: owner },
      intent,
      nonce: String(nonce),
      venueClientOrderId: null,
      typedData: {},
      digest: `0x${nonce}`,
      builderFee: null,
      preparedAt: at(minute),
    };
    await store.insertOnce(who, key, prepared, at(minute));
    await store.signOnce(who, key, { digest: `0x${nonce}`, signature: '0xsig', signedBy: owner }, at(minute));
    if (outcome) await store.recordOutcome(who, key, outcome, at(minute));
    return key;
  };
  const read = (userId = ME, since = at(0), until: Date | null = null) =>
    readOwnActions(store, { userId, account, symbol: 'BTC-PERP', since, until }, at(59));
  return { store, signed, read };
}

describe('everything one person signed in one market', () => {
  it('tells each order, stop, cancel, leverage and margin in its order, with its own answer', async () => {
    const { signed, read } = await book();
    await signed(1, { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' });
    const stop = order('stop', {
      side: 'sell',
      reduceOnly: true,
      trigger: { price: parseAmount('48000'), source: 'mark', role: 'stop_loss' },
      parentClientOrderKey: `order:${OWNER}:entry`,
    });
    await signed(2, { kind: 'place_orders', orders: [order('entry'), stop], actionKey: 'x' }, legs(true, false));
    await signed(3, { kind: 'update_isolated_margin', symbol: 'BTC-PERP', direction: 'add', amount: parseAmount('12.5'), changeKey: 'm' });
    await signed(4, order('close', { side: 'sell', reduceOnly: true }), null);
    const { actions, more } = venueOwnActionsSchema.parse(await read());
    expect(more).toBe(false);
    expect(actions.map(({ did, state, at: when }) => [when.slice(14, 16), did.what, state])).toEqual([
      ['01', 'leverage', 'accepted'],
      ['02', 'order', 'accepted'],
      ['02', 'order', 'refused'],
      ['03', 'margin', 'accepted'],
      ['04', 'order', 'unanswered'],
    ]);
    expect(actions[1]!.did).toMatchObject({
      order: { venueClientOrderId: venueClientOrderId(VENUE, `order:${OWNER}:entry`), amount: '0.123456789012345678', trigger: null },
    });
    expect(actions[2]).toMatchObject({
      refusal: { code: 'venue_rejected', detail: 'Too far away.' },
      did: {
        order: { trigger: { price: '48000', role: 'stop_loss' }, parentClientOrderId: venueClientOrderId(VENUE, `order:${OWNER}:entry`) },
      },
    });
  });

  // Catches: another person who names this wallet reads what its owner did.
  it('gives nothing of anybody else, of another wallet or another market', async () => {
    const { signed, read } = await book();
    await signed(1, order('mine'));
    await signed(2, order('elsewhere', { symbol: 'ETH-PERP' }));
    await signed(3, order('other wallet'), YES, ME, '0x00000000000000000000000000000000000000b2');
    expect((await read()).actions).toHaveLength(1);
    expect((await read('person-2')).actions).toEqual([]);
    expect((await read(ME, at(2))).actions).toEqual([]);
    expect((await read(ME, at(0), at(0))).actions).toEqual([]);
  });

  it('never calls an order accepted whose own answer is missing', async () => {
    const { signed, read } = await book();
    await signed(1, { kind: 'place_orders', orders: [order('a'), order('b')], actionKey: 'x' }, legs(true));
    expect((await read()).actions.map((one) => one.state)).toEqual(['accepted', 'unanswered']);
  });
});
