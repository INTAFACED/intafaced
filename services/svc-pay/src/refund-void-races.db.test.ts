import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  MemoryLedger,
  formatAmount,
  merchantClearing,
  parseAmount as amt,
  type Amount,
  type MemoryLedgerBook,
} from '@intafaced/ledger-client';
import { payLedgerOver } from './ledger-client.js';
import { payServiceOver, resetPay, SAGA_SECRET, sagaPayDatabase } from './saga-fixture-test.js';
import type { PayService, PaymentView } from './payment-service.js';
import { RailRegistry } from './rails/registry.js';
import { CardSandboxAdapter } from './rails/card-sandbox.js';
import { BankPayoutAbsentAdapter } from './rails/bank-payout.js';
import { railFailure, type PaymentIntent, type RailResult, type RailVoidRequest } from './rails/rail-adapter.js';
import { randomUUID } from 'node:crypto';
import Fastify from 'fastify';
import { encodePrincipal, signPrincipalHeader, type Context } from '@intafaced/contracts';
import type { Principal } from '@intafaced/auth';
import { createPayRouter } from './router.js';
import type { UserMoneyService } from './user-money-service.js';
import { registerPublicPayRest } from './public-rest.js';
import { MemoryRestIdempotencyStore } from './rest-idempotency.js';

const MERCHANT_USER = '11111111-1111-4111-8111-111111111111';
const UNIT = 1n;
const AT = new Date('2026-12-20T00:00:00.000Z');

const pg = sagaPayDatabase();
beforeAll(() => pg.open());
afterAll(() => pg.close());

function gate(): { wait: Promise<void>; open: () => void } {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

class VoidableCardSandbox extends CardSandboxAdapter {
  readonly voided = new Map<string, string>();
  readonly captured = new Set<string>();
  readonly authorizedAmount = new Map<string, Amount>();
  voidCalls = 0;
  refundCalls: Array<{ refundId: string | undefined; amount: Amount }> = [];
  readonly refundedAtRail = new Set<string>();
  voidReply: ((req: RailVoidRequest) => Promise<RailResult>) | null = null;
  beforeVoid: (() => Promise<void>) | null = null;
  beforeCapture: (() => Promise<void>) | null = null;
  beforeRefund: (() => Promise<void>) | null = null;

  override async authorize(p: PaymentIntent): Promise<RailResult> {
    const result = await super.authorize(p);
    if (result.ok) this.authorizedAmount.set(result.railRef, result.amount);
    return result;
  }

  override async capture(ref: string): Promise<RailResult> {
    if (this.beforeCapture) await this.beforeCapture();
    if (this.voided.has(ref)) {
      return railFailure({
        railRef: ref,
        amount: 0n,
        assetId: 'USDT',
        failureCode: 'capture.voided',
        failureReason: 'TEST authorization was released',
      });
    }
    const result = await super.capture(ref);
    if (result.ok) this.captured.add(ref);
    return result;
  }

  override async refund(ref: string, amount: Amount, opts?: Parameters<CardSandboxAdapter['refund']>[2]): Promise<RailResult> {
    this.refundCalls.push({ refundId: opts?.refundId, amount });
    if (this.beforeRefund) await this.beforeRefund();
    const result = await super.refund(ref, amount, opts);
    if (result.ok && opts?.refundId !== undefined) this.refundedAtRail.add(`${ref}:${opts.refundId}`);
    return result;
  }

  async voidAuthorization(req: RailVoidRequest): Promise<RailResult> {
    this.voidCalls += 1;
    if (this.beforeVoid) await this.beforeVoid();
    if (this.voidReply) return this.voidReply(req);
    const amount = this.authorizedAmount.get(req.ref) ?? 0n;
    if (this.captured.has(req.ref)) {
      return railFailure({
        railRef: req.ref,
        amount,
        assetId: 'USDT',
        failureCode: 'void.already_captured',
        failureReason: 'TEST already captured',
      });
    }
    this.voided.set(req.ref, req.voidId ?? '');
    return { ok: true, status: 'voided', railRef: req.ref, amount, assetId: 'USDT', at: AT };
  }
}

let ledger: MemoryLedger;
let card: VoidableCardSandbox;
let plainCard: CardSandboxAdapter;
let pay: PayService;
let plainPay: PayService;

beforeEach(async () => {
  await resetPay(pg.database());
  ledger = new MemoryLedger();
  card = new VoidableCardSandbox({ secret: SAGA_SECRET, toleranceSeconds: 300 });
  plainCard = new CardSandboxAdapter({ secret: SAGA_SECRET, toleranceSeconds: 300 });
  pay = payServiceOver(pg.database(), payLedgerOver(ledger as MemoryLedgerBook), new RailRegistry([card, new BankPayoutAbsentAdapter()]));
  plainPay = payServiceOver(
    pg.database(),
    payLedgerOver(ledger as MemoryLedgerBook),
    new RailRegistry([plainCard, new BankPayoutAbsentAdapter()]),
  );
});

const sql = () => pg.database().sql;

async function authorized(amount: string, on: PayService = pay): Promise<{ merchantId: string; payment: PaymentView }> {
  const merchant = await on.createMerchant({ userId: MERCHANT_USER, pricing: { feeBps: 0 } });
  const created = await on.createPayment({
    merchantId: merchant.id,
    amount: amt(amount),
    assetId: 'USDT',
    method: 'card',
    railAdapter: 'card-sandbox',
    instrument: { kind: 'card', token: 'tok_ok' },
  });
  const payment = await on.authorize(created.id);
  expect(payment.status).toBe('authorized');
  return { merchantId: merchant.id, payment };
}

async function captured(amount: string): Promise<{ merchantId: string; payment: PaymentView }> {
  const { merchantId, payment } = await authorized(amount);
  const done = await pay.capture(payment.id);
  expect(done.status).toBe('captured');
  return { merchantId, payment: done };
}

async function clearingOf(merchantId: string): Promise<Amount> {
  return (await ledger.balance(merchantClearing(merchantId, 'USDT'))).amount;
}

async function eventsOf(paymentId: string, event: string): Promise<Array<Record<string, unknown>>> {
  const rows = await sql()<Array<{ payload: Record<string, unknown> }>>`
    SELECT payload FROM pay.payment_events WHERE payment_id = ${paymentId} AND event = ${event} ORDER BY seq
  `;
  return rows.map((r) => r.payload);
}

async function refundedTotal(paymentId: string): Promise<Amount> {
  return (await eventsOf(paymentId, 'refunded')).reduce((sum, e) => sum + amt(String(e.amount)), 0n);
}

function codeOf(result: PromiseSettledResult<unknown>): string | undefined {
  if (result.status === 'fulfilled') return undefined;
  return (result.reason as { code?: string }).code ?? String(result.reason);
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomAmount(next: () => number, maxWhole: number): Amount {
  const whole = BigInt(Math.floor(next() * maxWhole));
  const micro = BigInt(Math.floor(next() * 1_000_000));
  const value = whole * 10n ** 18n + micro * 10n ** 12n;
  return value > 0n ? value : 10n ** 12n;
}

describe('refund amount cases', () => {
  it('refunds the smallest unit the ledger carries and counts it exactly', async () => {
    const { merchantId, payment } = await captured('10');
    const view = await pay.refund(payment.id, UNIT, { refundId: 'r-dust' });
    expect(view.refundedAmount).toBe(UNIT);
    expect(view.status).toBe('captured');
    expect(await clearingOf(merchantId)).toBe(amt('10') - UNIT);
  });

  it('refunding exactly what is left closes the payment; one unit more is refused and moves nothing', async () => {
    const { merchantId, payment } = await captured('10');
    await pay.refund(payment.id, amt('3.333333333333333333'), { refundId: 'r-1' });
    await pay.refund(payment.id, amt('6.666666666666666666'), { refundId: 'r-2' });
    expect(await clearingOf(merchantId)).toBe(UNIT);

    await expect(pay.refund(payment.id, 2n * UNIT, { refundId: 'r-over' })).rejects.toMatchObject({
      code: 'pay.refund_exceeds_captured',
      detail: { refundable: '0.000000000000000001', requested: '0.000000000000000002' },
    });
    expect(await clearingOf(merchantId)).toBe(UNIT);
    expect(await ledger.getTxByKey(`payment.refund:${payment.id}:r-over`)).toBeNull();
    expect(card.refundCalls.map((c) => c.refundId)).toEqual(['r-1', 'r-2']);

    const closed = await pay.refund(payment.id, UNIT, { refundId: 'r-last' });
    expect(closed.status).toBe('refunded');
    expect(closed.refundedAmount).toBe(amt('10'));
    expect(await clearingOf(merchantId)).toBe(0n);
    await expect(pay.refund(payment.id, UNIT, { refundId: 'r-after' })).rejects.toMatchObject({ code: 'pay.nothing_captured' });
  });

  it('refuses a zero or negative amount before anything is locked, posted or sent', async () => {
    const { merchantId, payment } = await captured('10');
    for (const amount of [0n, -UNIT, -amt('5')]) {
      await expect(pay.refund(payment.id, amount, { refundId: `r-${amount}` })).rejects.toMatchObject({ code: 'pay.invalid_amount' });
    }
    expect(await eventsOf(payment.id, 'refund.posted')).toEqual([]);
    expect(card.refundCalls).toEqual([]);
    expect(await clearingOf(merchantId)).toBe(amt('10'));
  });

  it('an amount far above the capture, even at the edge of the ledger column, is refused by name and moves nothing', async () => {
    const { merchantId, payment } = await captured('10');
    const widest = 10n ** 38n - 1n;
    await expect(pay.refund(payment.id, widest, { refundId: 'r-wide' })).rejects.toMatchObject({ code: 'pay.refund_exceeds_captured' });
    expect(card.refundCalls).toEqual([]);
    expect(await clearingOf(merchantId)).toBe(amt('10'));
  });

  it('the same refund id with a one-unit different amount is a conflict, never a second refund', async () => {
    const { merchantId, payment } = await captured('10');
    await pay.refund(payment.id, amt('4'), { refundId: 'r-same' });
    await expect(pay.refund(payment.id, amt('4') + UNIT, { refundId: 'r-same' })).rejects.toMatchObject({
      code: 'pay.refund_id_conflict',
    });
    expect(await clearingOf(merchantId)).toBe(amt('6'));
    expect(card.refundCalls).toHaveLength(1);
  });
});

describe('refund races', () => {
  it('two refunds that each fit but together exceed the capture: exactly one moves money', async () => {
    const { merchantId, payment } = await captured('10');
    const atRail = gate();
    const release = gate();
    card.beforeRefund = async () => {
      atRail.open();
      await release.wait;
    };
    const first = pay.refund(payment.id, amt('6'), { refundId: 'r-a' });
    await atRail.wait;
    card.beforeRefund = null;

    await expect(pay.refund(payment.id, amt('6'), { refundId: 'r-b' })).rejects.toMatchObject({
      code: 'pay.refund_in_flight',
      detail: { refundId: 'r-a' },
    });
    release.open();
    await expect(first).resolves.toMatchObject({ refundedAmount: amt('6') });

    await expect(pay.refund(payment.id, amt('6'), { refundId: 'r-b' })).rejects.toMatchObject({
      code: 'pay.refund_exceeds_captured',
      detail: { refundable: '4', requested: '6' },
    });
    expect(await clearingOf(merchantId)).toBe(amt('4'));
    expect(card.refundCalls.map((c) => c.refundId)).toEqual(['r-a']);
    expect(await ledger.getTxByKey(`payment.refund:${payment.id}:r-b`)).toBeNull();
  });

  it('the same refund id sent twice at once books once and refunds once at the rail', async () => {
    const { merchantId, payment } = await captured('10');
    const results = await Promise.allSettled([
      pay.refund(payment.id, amt('4'), { refundId: 'r-twice' }),
      pay.refund(payment.id, amt('4'), { refundId: 'r-twice' }),
    ]);
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
    for (const r of results) if (r.status === 'rejected') expect(codeOf(r)).toBe('pay.refund_in_flight');

    const replay = await pay.refund(payment.id, amt('4'), { refundId: 'r-twice' });
    expect(replay.refundedAmount).toBe(amt('4'));
    expect(await eventsOf(payment.id, 'refunded')).toHaveLength(1);
    expect(await eventsOf(payment.id, 'refund.posted')).toHaveLength(1);
    expect(await clearingOf(merchantId)).toBe(amt('6'));
    expect(card.refundedAtRail.size).toBe(1);
  });

  it('a rail refusal while another refund waits reverses only its own refund', async () => {
    const { merchantId, payment } = await captured('10');
    card.failNext('acquirer.unavailable');
    await expect(pay.refund(payment.id, amt('4'), { refundId: 'r-refused' })).rejects.toMatchObject({ code: 'pay.rail_failed' });
    expect(await clearingOf(merchantId)).toBe(amt('10'));

    const results = await Promise.allSettled([
      pay.refund(payment.id, amt('7'), { refundId: 'r-x' }),
      pay.refund(payment.id, amt('7'), { refundId: 'r-y' }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const loser = results.find((r) => r.status === 'rejected')!;
    expect(['pay.refund_in_flight', 'pay.refund_exceeds_captured']).toContain(codeOf(loser));
    expect(await clearingOf(merchantId)).toBe(amt('3'));
    expect(await refundedTotal(payment.id)).toBe(amt('7'));
    await expect(pay.refund(payment.id, amt('1'), { refundId: 'r-refused' })).rejects.toMatchObject({ code: 'pay.refund_id_spent' });
  });

  it('concurrent partial refunds never exceed the capture, and the ledger, the events and the rail agree (seeded)', async () => {
    for (let seed = 1; seed <= 10; seed += 1) {
      await resetPay(pg.database());
      ledger = new MemoryLedger();
      card = new VoidableCardSandbox({ secret: SAGA_SECRET, toleranceSeconds: 300 });
      pay = payServiceOver(
        pg.database(),
        payLedgerOver(ledger as MemoryLedgerBook),
        new RailRegistry([card, new BankPayoutAbsentAdapter()]),
      );
      const next = rng(seed);
      const capturedAmount = randomAmount(next, 500);
      const { merchantId, payment } = await captured(formatAmount(capturedAmount));
      const asks = Array.from({ length: 2 + Math.floor(next() * 5) }, (_, i) => ({
        refundId: `s${seed}-r${i}`,
        amount: next() < 0.2 ? capturedAmount : randomAmount(next, 250),
      }));

      const first = await Promise.allSettled(asks.map((a) => pay.refund(payment.id, a.amount, { refundId: a.refundId })));
      const retried = await Promise.allSettled(
        asks
          .filter((_, i) => codeOf(first[i]!) === 'pay.refund_in_flight')
          .map((a) => pay.refund(payment.id, a.amount, { refundId: a.refundId })),
      );
      for (const r of [...first, ...retried]) {
        if (r.status === 'rejected')
          expect(['pay.refund_in_flight', 'pay.refund_exceeds_captured', 'pay.nothing_captured']).toContain(codeOf(r));
      }

      const total = await refundedTotal(payment.id);
      const view = await pay.getPayment(payment.id);
      expect(total <= capturedAmount, `seed ${seed}: refunded ${formatAmount(total)} of ${formatAmount(capturedAmount)}`).toBe(true);
      expect(view.refundedAmount).toBe(total);
      expect(await clearingOf(merchantId)).toBe(capturedAmount - total);
      expect(view.status).toBe(total === capturedAmount ? 'refunded' : 'captured');
      const refundedIds = (await eventsOf(payment.id, 'refunded')).map((e) => String(e.refundId));
      expect(new Set(refundedIds).size).toBe(refundedIds.length);
      for (const id of refundedIds) expect(await ledger.getTxByKey(`payment.refund:${payment.id}:${id}`)).not.toBeNull();
      for (const a of asks) {
        if (refundedIds.includes(a.refundId)) continue;
        expect(await ledger.getTxByKey(`payment.refund:${payment.id}:${a.refundId}`)).toBeNull();
      }
      expect(card.refundedAtRail.size).toBe(refundedIds.length);
      expect(await eventsOf(payment.id, 'refund.reversed')).toEqual([]);
    }
  });
});

describe('void an authorization', () => {
  it('a rail that cannot release an authorization refuses by name, sends nothing and leaves the payment capturable', async () => {
    const { payment } = await authorized('10', plainPay);
    await expect(plainPay.voidAuthorization(payment.id, { voidId: 'v-1' })).rejects.toMatchObject({
      code: 'pay.void_unsupported',
      detail: { railId: 'card-sandbox' },
    });
    expect((await plainPay.getPayment(payment.id)).status).toBe('authorized');
    expect(await eventsOf(payment.id, 'rail.void')).toEqual([]);
    expect((await plainPay.capture(payment.id)).status).toBe('captured');
  });

  it('voids an authorized payment once: status failed, the rail asked once, nothing in the ledger', async () => {
    const { merchantId, payment } = await authorized('10');
    const voided = await pay.voidAuthorization(payment.id, { voidId: 'order-1:cancel' });
    expect(voided.status).toBe('failed');
    expect(voided.capturedAmount).toBe(0n);
    expect(card.voidCalls).toBe(1);
    expect(await eventsOf(payment.id, 'voided')).toEqual([
      expect.objectContaining({ voidId: 'order-1:cancel', amount: expect.stringMatching(/^10(\.0+)?$/) }),
    ]);
    expect(await clearingOf(merchantId)).toBe(0n);

    const again = await pay.voidAuthorization(payment.id, { voidId: 'order-1:cancel' });
    expect(again.status).toBe('failed');
    expect(card.voidCalls).toBe(1);

    await expect(pay.voidAuthorization(payment.id, { voidId: 'order-1:other' })).rejects.toMatchObject({
      code: 'pay.void_id_conflict',
      detail: { voidedUnder: 'order-1:cancel' },
    });
    await expect(pay.capture(payment.id)).rejects.toMatchObject({ code: 'pay.invalid_transition' });
    await expect(pay.refund(payment.id, amt('1'), { refundId: 'r-void' })).rejects.toMatchObject({ code: 'pay.nothing_captured' });
    expect(await clearingOf(merchantId)).toBe(0n);
  });

  it('a captured payment is refunded, not voided, and the rail is not asked', async () => {
    const { merchantId, payment } = await captured('10');
    await expect(pay.voidAuthorization(payment.id, { voidId: 'v-late' })).rejects.toMatchObject({
      code: 'pay.invalid_transition',
      detail: { from: 'captured' },
    });
    expect(card.voidCalls).toBe(0);
    expect(await clearingOf(merchantId)).toBe(amt('10'));
  });

  it('a blank or over-long void id is refused before the payment is read', async () => {
    const { payment } = await authorized('10');
    for (const voidId of ['', '   ', 'x'.repeat(201)]) {
      await expect(pay.voidAuthorization(payment.id, { voidId })).rejects.toMatchObject({ code: 'pay.invalid_void_id' });
    }
    expect(card.voidCalls).toBe(0);
    expect((await pay.getPayment(payment.id)).status).toBe('authorized');
  });

  it('a rail refusal leaves the payment authorized, records the attempt, and capture still works', async () => {
    const { payment } = await authorized('10');
    card.voidReply = async (req) =>
      railFailure({ railRef: req.ref, amount: 0n, assetId: 'USDT', failureCode: 'void.too_late', failureReason: 'TEST too late to void' });
    await expect(pay.voidAuthorization(payment.id, { voidId: 'v-refused' })).rejects.toMatchObject({
      code: 'pay.rail_failed',
      detail: { failureCode: 'void.too_late' },
    });
    expect((await pay.getPayment(payment.id)).status).toBe('authorized');
    expect(await eventsOf(payment.id, 'rail.void')).toEqual([expect.objectContaining({ ok: false, voidId: 'v-refused' })]);
    expect(await eventsOf(payment.id, 'voided')).toEqual([]);
    card.voidReply = null;
    expect((await pay.capture(payment.id)).status).toBe('captured');
  });

  it('a rail answer that is ok but not voided is not taken as a void', async () => {
    const { payment } = await authorized('10');
    card.voidReply = async (req) => ({ ok: true, status: 'pending', railRef: req.ref, amount: 0n, assetId: 'USDT', at: AT });
    await expect(pay.voidAuthorization(payment.id, { voidId: 'v-pending' })).rejects.toMatchObject({
      code: 'pay.rail_failed',
      detail: { failureCode: 'rail.status_pending' },
    });
    expect((await pay.getPayment(payment.id)).status).toBe('authorized');
  });

  it('a rail that throws mid-void leaves nothing recorded; the same void id then completes once', async () => {
    const { payment } = await authorized('10');
    card.beforeVoid = async () => {
      throw new Error('TEST timeout before the rail answered');
    };
    await expect(pay.voidAuthorization(payment.id, { voidId: 'v-retry' })).rejects.toThrow('TEST timeout');
    expect((await pay.getPayment(payment.id)).status).toBe('authorized');
    expect(await eventsOf(payment.id, 'rail.void')).toEqual([]);

    card.beforeVoid = null;
    expect((await pay.voidAuthorization(payment.id, { voidId: 'v-retry' })).status).toBe('failed');
    expect(await eventsOf(payment.id, 'voided')).toHaveLength(1);
  });

  it('void first, capture waiting on the row: the capture is refused and posts nothing', async () => {
    const { merchantId, payment } = await authorized('10');
    const atRail = gate();
    const release = gate();
    card.beforeVoid = async () => {
      atRail.open();
      await release.wait;
    };
    const voiding = pay.voidAuthorization(payment.id, { voidId: 'v-race' });
    await atRail.wait;
    const capturing = pay.capture(payment.id);
    release.open();
    await expect(voiding).resolves.toMatchObject({ status: 'failed' });
    await expect(capturing).rejects.toMatchObject({ code: 'pay.invalid_transition' });
    expect(card.captured.size).toBe(0);
    expect(await clearingOf(merchantId)).toBe(0n);
  });

  it('capture first, void waiting on the row: the void is refused and the capture is booked once', async () => {
    const { merchantId, payment } = await authorized('10');
    const atRail = gate();
    const release = gate();
    card.beforeCapture = async () => {
      atRail.open();
      await release.wait;
    };
    const capturing = pay.capture(payment.id);
    await atRail.wait;
    const voiding = pay.voidAuthorization(payment.id, { voidId: 'v-late-race' });
    release.open();
    await expect(capturing).resolves.toMatchObject({ status: 'captured' });
    await expect(voiding).rejects.toMatchObject({ code: 'pay.invalid_transition', detail: { from: 'captured' } });
    expect(card.voidCalls).toBe(0);
    expect(await clearingOf(merchantId)).toBe(amt('10'));
  });

  it('void and capture fired together, many times: exactly one wins and the ledger agrees with it', async () => {
    for (let round = 0; round < 8; round += 1) {
      await resetPay(pg.database());
      ledger = new MemoryLedger();
      card = new VoidableCardSandbox({ secret: SAGA_SECRET, toleranceSeconds: 300 });
      pay = payServiceOver(
        pg.database(),
        payLedgerOver(ledger as MemoryLedgerBook),
        new RailRegistry([card, new BankPayoutAbsentAdapter()]),
      );
      const { merchantId, payment } = await authorized('25');
      const ops = [() => pay.capture(payment.id), () => pay.voidAuthorization(payment.id, { voidId: `v-${round}` })];
      if (round % 2 === 1) ops.reverse();
      const results = await Promise.allSettled(ops.map((op) => op()));
      expect(
        results.filter((r) => r.status === 'fulfilled'),
        `round ${round}`,
      ).toHaveLength(1);
      for (const r of results) if (r.status === 'rejected') expect(codeOf(r)).toBe('pay.invalid_transition');

      const final = await pay.getPayment(payment.id);
      if (final.status === 'captured') {
        expect(await clearingOf(merchantId)).toBe(amt('25'));
        expect(await eventsOf(payment.id, 'voided')).toEqual([]);
        expect(card.voided.size).toBe(0);
      } else {
        expect(final.status).toBe('failed');
        expect(await clearingOf(merchantId)).toBe(0n);
        expect(card.captured.size).toBe(0);
      }
    }
  });
});

describe('the refund and void doors', () => {
  const EDGE_SECRET = 'svc-pay-refund-void-doors-edge-secret-32';
  const strict = process.env.PROCEDURE_REFUSALS_STRICT;
  beforeEach(() => {
    process.env.PROCEDURE_REFUSALS_STRICT = '1';
  });
  afterEach(() => {
    if (strict === undefined) delete process.env.PROCEDURE_REFUSALS_STRICT;
    else process.env.PROCEDURE_REFUSALS_STRICT = strict;
  });

  function caller(on: PayService, rails: RailRegistry) {
    const ctx: Context = {
      principal: {
        userId: MERCHANT_USER,
        sub: MERCHANT_USER,
        sid: randomUUID(),
        scopes: ['pay:read', 'pay:write', 'pay:refund'],
        mfa: true,
        tier: 'full',
        expiresAt: new Date('2099-01-01T00:00:00Z'),
      },
      service: null,
      region: 'DE',
      requestId: randomUUID(),
    };
    return createPayRouter(on, rails, {} as UserMoneyService).createCaller(ctx);
  }

  it('payment.void releases the authorization through the record, and refuses by its declared code where the rail cannot', async () => {
    const voidable = new RailRegistry([card, new BankPayoutAbsentAdapter()]);
    const { payment } = await authorized('10');
    const out = await caller(pay, voidable).payment.void({ paymentId: payment.id, voidId: 'door-void' });
    expect(out.status).toBe('failed');

    const plain = new RailRegistry([plainCard, new BankPayoutAbsentAdapter()]);
    const other = await plainPay.createPayment({
      merchantId: payment.merchantId,
      amount: amt('3'),
      assetId: 'USDT',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: 'tok_ok' },
    });
    await plainPay.authorize(other.id);
    await expect(caller(plainPay, plain).payment.void({ paymentId: other.id, voidId: 'door-void' })).rejects.toMatchObject({
      code: 'PRECONDITION_FAILED',
      message: expect.stringContaining('pay.void_unsupported'),
    });
    await expect(caller(pay, voidable).payment.void({ paymentId: payment.id, voidId: 'door-other' })).rejects.toMatchObject({
      code: 'CONFLICT',
      message: expect.stringContaining('pay.void_id_conflict'),
    });
    await expect(caller(pay, voidable).payment.void({ paymentId: payment.id, voidId: '  ' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
  });

  it('payment.refund refuses a zero or ledger-wide amount at the record, and a rail refusal is a declared code', async () => {
    const rails = new RailRegistry([card, new BankPayoutAbsentAdapter()]);
    const { merchantId, payment } = await captured('10');
    const api = caller(pay, rails);
    for (const amount of ['0', '0.000000000000000000', '100000000000000000000', '123456789012345678901.5']) {
      await expect(api.payment.refund({ paymentId: payment.id, amount, refundId: `door-${amount}` })).rejects.toMatchObject({
        code: 'BAD_REQUEST',
      });
    }
    expect(card.refundCalls).toEqual([]);
    expect(await clearingOf(merchantId)).toBe(amt('10'));

    await expect(
      api.payment.refund({ paymentId: payment.id, amount: '99999999999999999999.999999999999999999', refundId: 'door-wide' }),
    ).rejects.toMatchObject({ code: 'CONFLICT', message: expect.stringContaining('pay.refund_exceeds_captured') });

    card.failNext('acquirer.unavailable');
    await expect(api.payment.refund({ paymentId: payment.id, amount: '1', refundId: 'door-refused' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: expect.stringContaining('pay.rail_failed'),
    });
    const ok = await api.payment.refund({ paymentId: payment.id, amount: '0.000000000000000001', refundId: 'door-dust' });
    expect(ok.refundedAmount).toBe('0.000000000000000001');
    expect(await clearingOf(merchantId)).toBe(amt('10') - UNIT);
  });

  it('the public REST refund answers a ledger-wide or zero amount with a typed 400, never a 500, and moves nothing', async () => {
    const { merchantId, payment } = await captured('10');
    const app = Fastify({ logger: false });
    try {
      await registerPublicPayRest(app, {
        edgeSecret: EDGE_SECRET,
        serviceName: 'svc-pay',
        pay,
        idempotency: new MemoryRestIdempotencyStore(),
      });
      await app.ready();
      const principal: Principal = {
        sub: MERCHANT_USER,
        userId: MERCHANT_USER,
        sid: randomUUID(),
        scopes: ['pay:read', 'pay:write', 'pay:refund'],
        tier: 'basic',
        mfa: false,
        key_env: 'sandbox',
        expiresAt: new Date('2099-01-01T00:00:00Z'),
      };
      const raw = encodePrincipal(principal);
      const headers = {
        'x-intafaced-principal': raw,
        'x-intafaced-principal-sig': signPrincipalHeader(raw, EDGE_SECRET, 'DE'),
        'x-intafaced-region': 'DE',
        'content-type': 'application/json',
      };
      for (const amount of ['100000000000000000000', '0', '0.0']) {
        const response = await app.inject({
          method: 'POST',
          url: `/v1/payments/${payment.id}/refund`,
          headers: { ...headers, 'idempotency-key': `rest-${amount}` },
          payload: { amount, refundId: `rest-${amount}` },
        });
        expect(response.statusCode, `${amount}: ${response.body}`).toBe(400);
        expect(response.json()).toMatchObject({ error: { code: 'pay.invalid_amount' } });
      }
      expect(card.refundCalls).toEqual([]);
      expect(await clearingOf(merchantId)).toBe(amt('10'));
    } finally {
      await app.close();
    }
  });
});
