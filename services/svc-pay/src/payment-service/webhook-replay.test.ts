import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import type { RailEvent, RailEventType } from '../rails/rail-adapter.js';
import { deliveryFactsOf, markerPayloadOf, sameDelivery, storedFactsOf, type DeliveryFacts } from './webhook-replay.js';

const PAYMENT = '00000000-0000-4000-8000-000000000001';

function event(over: Partial<RailEvent> = {}): RailEvent {
  return {
    railId: 'card-sandbox',
    eventId: 'evt_1',
    type: 'captured',
    railRef: 'ch_1',
    amount: parseAmount('100'),
    assetId: 'USDT',
    occurredAt: new Date('2026-06-01T00:00:00.000Z'),
    ...over,
  };
}

const roundTrip = (paymentId: string, e: RailEvent): DeliveryFacts => storedFactsOf({ payment_id: paymentId, payload: markerPayloadOf(e) });

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TYPES: readonly RailEventType[] = [
  'authorized',
  'captured',
  'failed',
  'refunded',
  'funds.available',
  'funds.pending',
  'dispute.opened',
];

function randomEvent(next: () => number): RailEvent {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!;
  const whole = Math.floor(next() * 1_000_000);
  const frac = Math.floor(next() * 1_000_000)
    .toString()
    .padStart(6, '0');
  return event({
    eventId: `evt_${Math.floor(next() * 1e9)}`,
    type: pick(TYPES),
    railRef: `ch_${Math.floor(next() * 1e6)}`,
    amount: next() < 0.2 ? undefined : parseAmount(`${whole}.${frac}`),
    assetId: next() < 0.2 ? undefined : pick(['USDT', 'USDC', 'EUR']),
    failureCode: next() < 0.7 ? undefined : pick(['card.declined', 'rail.failed']),
    occurredAt: new Date(1_700_000_000_000 + Math.floor(next() * 1e10)),
  });
}

describe('what a rail delivery says (PH-merchant-10)', () => {
  it('the marker a delivery writes reads back as that same delivery', () => {
    const e = event();
    expect(sameDelivery(roundTrip(PAYMENT, e), deliveryFactsOf(PAYMENT, e))).toBe(true);
  });

  // Catches: a rail that omits occurredAt gets the arrival time, so its own retry would read as a reused id and be refused.
  it('a copy that differs only in when it happened is the same delivery', () => {
    const first = event({ occurredAt: new Date('2026-06-01T00:00:00.000Z') });
    const retry = event({ occurredAt: new Date('2026-06-03T09:30:00.000Z') });
    expect(sameDelivery(roundTrip(PAYMENT, first), deliveryFactsOf(PAYMENT, retry))).toBe(true);
  });

  it('the same amount written two ways is the same delivery', () => {
    expect(sameDelivery(roundTrip(PAYMENT, event({ amount: parseAmount('100.000') })), deliveryFactsOf(PAYMENT, event()))).toBe(true);
  });

  const changes: ReadonlyArray<[string, Partial<RailEvent> | { paymentId: string }]> = [
    ['another payment', { paymentId: '00000000-0000-4000-8000-000000000002' }],
    ['another type', { type: 'failed' }],
    ['another rail reference', { railRef: 'ch_2' }],
    ['another amount', { amount: parseAmount('100.000001') }],
    ['no amount', { amount: undefined }],
    ['another asset', { assetId: 'USDC' }],
    ['no asset', { assetId: undefined }],
    ['a failure code', { failureCode: 'card.declined' }],
  ];
  for (const [name, change] of changes) {
    it(`a delivery with ${name} under the same id is a different delivery`, () => {
      const stored = roundTrip(PAYMENT, event());
      const incoming =
        'paymentId' in change ? deliveryFactsOf(change.paymentId, event()) : deliveryFactsOf(PAYMENT, event(change as Partial<RailEvent>));
      expect(sameDelivery(stored, incoming)).toBe(false);
    });
  }

  it('a marker with no payload never matches a real delivery', () => {
    const stored = storedFactsOf({ payment_id: PAYMENT, payload: null });
    expect(sameDelivery(stored, deliveryFactsOf(PAYMENT, event()))).toBe(false);
  });

  it('property: every delivery matches its own marker whatever its arrival time, and no single changed fact matches', () => {
    const next = rng(0x5eed_0010);
    for (let i = 0; i < 500; i++) {
      const e = randomEvent(next);
      const stored = roundTrip(PAYMENT, e);
      expect(sameDelivery(stored, deliveryFactsOf(PAYMENT, { ...e, occurredAt: new Date(e.occurredAt.getTime() + 1 + i) }))).toBe(true);

      const other = randomEvent(next);
      const mutants: RailEvent[] = [
        { ...e, type: e.type === other.type ? (e.type === 'captured' ? 'failed' : 'captured') : other.type },
        { ...e, railRef: `${e.railRef}x` },
        { ...e, amount: e.amount === undefined ? parseAmount('1') : e.amount + 1n },
        { ...e, assetId: e.assetId === undefined ? 'USDT' : `${e.assetId}x` },
        { ...e, failureCode: e.failureCode === undefined ? 'rail.failed' : `${e.failureCode}x` },
      ];
      for (const m of mutants) expect(sameDelivery(stored, deliveryFactsOf(PAYMENT, m))).toBe(false);
    }
  });
});
