import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { MemoryLedger, insuranceFund, parseAmount, railBoundary, recipes, type LedgerTx, type PostRequest } from '@intafaced/ledger-client';
import { postDisputeOpening, postDisputeShortfall, postDisputeShortfallRecovered, postDisputeWon } from './chargeback-ledger.js';

// Every chargeback post takes the ledger's answer as booked only when it is the answer to that post: the same key,
// module and reason, and every leg on the same account, side and amount. An answer off in any one fact is refused with
// pay.ledger_receipt_mismatch, and an honest answer is returned as the post's transaction.

const MERCHANT = '33333333-3333-4333-8333-333333333333';
const MERCHANT_USER = '44444444-4444-4444-8444-444444444444';
const PAYMENT = 'pay-cb-prop';
const RAIL = 'card-sandbox';

type Post = 'opening' | 'shortfall' | 'won' | 'recovered';
type Tamper = 'honest' | 'foreign' | 'key' | 'module' | 'reason' | 'blank id' | 'amount' | 'side' | 'dropped leg';

/** Cents as a ledger amount string, at least one cent. */
const money = fc.integer({ min: 1, max: 1_000_000 }).map((c) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, '0')}`);

function tampered(tx: LedgerTx, how: Tamper, foreign: LedgerTx, leg: number): LedgerTx {
  const at = leg % tx.entries.length;
  const entries = tx.entries.map((e, i) =>
    i !== at
      ? e
      : how === 'amount'
        ? { ...e, amount: e.amount + 1n }
        : how === 'side'
          ? { ...e, direction: e.direction === 'debit' ? ('credit' as const) : ('debit' as const) }
          : e,
  );
  switch (how) {
    case 'honest':
      return tx;
    case 'foreign':
      return foreign;
    case 'key':
      return { ...tx, idempotencyKey: `${tx.idempotencyKey}:other` };
    case 'module':
      return { ...tx, module: tx.module === 'pay' ? 'trade' : 'pay' };
    case 'reason':
      return { ...tx, reason: `${tx.reason}.other` };
    case 'blank id':
      return { ...tx, id: ' ' };
    case 'dropped leg':
      return { ...tx, entries: tx.entries.filter((_, i) => i !== at) };
    default:
      return { ...tx, entries };
  }
}

describe('chargeback posts take only their own ledger receipt as booked', () => {
  // Catches: a chargeback post (or a new one copied from it) that posts to the ledger and returns whatever receipt comes
  // back, so a replayed foreign transaction or a receipt off by one leg's amount or side marks the dispute's money as
  // moved when it was not. Types accept any LedgerTx as the answer, and the example tests feed each post one fixed
  // foreign receipt, never one tampered in a single fact of its own post.
  it('refuses a receipt off in any one fact and returns the honest one, for all four posts', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.constantFrom<Post>('opening', 'shortfall', 'won', 'recovered'),
        fc.constantFrom<Tamper>('honest', 'foreign', 'key', 'module', 'reason', 'blank id', 'amount', 'side', 'dropped leg'),
        money,
        money,
        fc.nat(7),
        fc.stringMatching(/^[a-z0-9]{1,12}$/),
        async (post, how, captured, covered, leg, dispute) => {
          const inner = new MemoryLedger();
          const foreign = await inner.post(
            recipes.paymentCapture({
              paymentId: PAYMENT,
              merchantId: MERCHANT,
              assetId: 'USDT',
              amount: parseAmount(captured),
              rail: RAIL,
              railRef: `ch_${PAYMENT}`,
            }),
          );
          await inner.post({
            idempotencyKey: `test.insurance.seed:${dispute}`,
            module: 'pay',
            reason: 'test.insurance.funded',
            entries: [
              { account: railBoundary('test-seed', 'USDT'), direction: 'credit', amount: parseAmount(covered) },
              { account: insuranceFund('USDT'), direction: 'debit', amount: parseAmount(covered) },
            ],
          });
          const open = {
            disputeId: `dsp-${dispute}`,
            paymentId: PAYMENT,
            merchantId: MERCHANT,
            merchantUserId: MERCHANT_USER,
            assetId: 'USDT',
            rail: RAIL,
            fromClearing: parseAmount(captured),
            fromMerchantBalance: parseAmount('0'),
          };
          const short = {
            disputeId: open.disputeId,
            paymentId: PAYMENT,
            merchantId: MERCHANT,
            assetId: 'USDT',
            rail: RAIL,
            amount: parseAmount(covered),
          };
          if (post === 'won' || post === 'recovered') await inner.post(recipes.chargebackOpen(open));
          if (post === 'recovered') await inner.post(recipes.chargebackShortfall(short));

          let request: PostRequest | undefined;
          const ledger = Object.assign(Object.create(inner) as MemoryLedger, {
            post: async (req: PostRequest) => {
              request = req;
              return tampered(await inner.post(req), how, foreign, leg);
            },
          });
          const posting =
            post === 'opening'
              ? postDisputeOpening(ledger, open)
              : post === 'shortfall'
                ? postDisputeShortfall(ledger, short)
                : post === 'won'
                  ? postDisputeWon(ledger, open)
                  : postDisputeShortfallRecovered(ledger, short);
          const outcome = await posting.then(
            (r) => ({ ok: true as const, txId: r.txId }),
            (e: unknown) => ({ ok: false as const, code: (e as { code?: unknown }).code }),
          );
          if (how === 'honest') {
            const booked = await inner.getTxByKey(request?.idempotencyKey ?? '');
            expect(outcome).toEqual({ ok: true, txId: booked?.id });
          } else {
            expect(outcome).toEqual({ ok: false, code: 'pay.ledger_receipt_mismatch' });
          }
          expect(inner.reconcile()).toEqual({ ok: true });
        },
      ),
      { numRuns: 200, includeErrorInReport: true },
    );
  });
});
