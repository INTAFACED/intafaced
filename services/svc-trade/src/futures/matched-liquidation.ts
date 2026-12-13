import { formatAmount, type Amount } from '@intafaced/ledger-client';
import { INSURANCE_UNDERFUNDED } from './insurance-bound.js';
import { runLastResortAdlAfterInsuranceUnderfunded } from './liquidation-adl-gate.js';
import type { AdlLastResortOutcome } from './adl-last-resort.js';
import type { LiquidationRungStore, RungRecord } from './liquidation-rungs.js';
import type { IncreasingOrderBook, LiquidationPositionRow, LiquidationTickDeps, LiquidationTickItemResult } from './liquidation-tick.js';
import type { DatedSettlementRestingOrders } from './dated-futures-settlement.js';

const LIQUIDATION_SUBMIT_UNKNOWN = 'trade.futures_submit_unknown' as const;
const LIQUIDATION_MATCHED_UNWIRED = 'trade.liquidation_matched_unwired' as const;
const LIQUIDATION_ADL_CONTINUING = 'trade.liquidation_adl_continuing' as const;

const LIQUIDATION_ADL_PAIRS_PER_DRIVE = 16;

export interface LiquidationBookInput {
  readonly rungId: string;
  readonly liquidationId: string;
  readonly positionId: string;
  readonly sizeClosed: Amount;
  readonly closesPosition: boolean;
  readonly mark: Amount;
}

export type LiquidationBookResult =
  | { readonly status: 'done'; readonly orderId: string; readonly filled: Amount; readonly code: string | null }
  | { readonly status: 'waiting'; readonly orderId: string; readonly code: string; readonly reason: string };

export interface MatchedLiquidationPort {
  readonly enabled: boolean;
  readiness(): string | null;
  trancheFor(input: { marketId: string; positionSize: Amount; sizeClosed: Amount }): Promise<Amount>;
  driveBook(input: LiquidationBookInput): Promise<LiquidationBookResult>;
  readonly increasingOrders: IncreasingOrderBook;
  readonly expiredOrders?: DatedSettlementRestingOrders;
  openSize(positionId: string): Promise<Amount | null>;
}

export async function driveMatchedRung(
  deps: LiquidationTickDeps,
  rungs: LiquidationRungStore,
  row: LiquidationPositionRow,
  rung: RungRecord,
): Promise<LiquidationTickItemResult> {
  const port = deps.matched;
  const label = `rung ${rung.rungId} (matched) tranche=${formatAmount(rung.plan.sizeClosed)}`;
  if (!port) {
    return {
      positionId: row.positionId,
      outcome: 'errored',
      reason: LIQUIDATION_MATCHED_UNWIRED,
      summary: `${label}: a liquidation is working in the book but this process has no matched-order port — it is not re-planned at the mark`,
    };
  }
  const target = rung.fromSize - rung.plan.sizeClosed;
  let bookNote = 'book settled earlier';

  if (rung.state === 'planned') {
    if (rung.plan.markPrice == null) {
      return {
        positionId: row.positionId,
        outcome: 'errored',
        reason: 'trade.liquidation_rung_mark_missing',
        summary: `${label}: the rung carries no mark to draw the band around — this needs an operator`,
      };
    }
    const book = await port.driveBook({
      rungId: rung.rungId,
      liquidationId: rung.liquidationId,
      positionId: row.positionId,
      sizeClosed: rung.plan.sizeClosed,
      closesPosition: target === 0n,
      mark: rung.plan.markPrice,
    });
    if (book.status === 'waiting') {
      return {
        positionId: row.positionId,
        outcome:
          book.code === LIQUIDATION_SUBMIT_UNKNOWN
            ? 'errored'
            : book.code === INSURANCE_UNDERFUNDED
              ? 'skipped_insurance_underfunded'
              : 'in_book',
        reason: book.code,
        summary: `${label} order ${book.orderId}: ${book.reason}`,
      };
    }
    await rungs.markPosted(rung.rungId);
    bookNote = `book filled ${formatAmount(book.filled)}${book.code ? ` (${book.code})` : ''}`;
  }

  const remainderNow = async (): Promise<Amount> => {
    const size = await port.openSize(row.positionId);
    if (size == null || size <= target) return 0n;
    return size - target;
  };
  let remainder = await remainderNow();
  const startRemainder = remainder;
  let adl: AdlLastResortOutcome | null = null;
  for (let i = 0; i < LIQUIDATION_ADL_PAIRS_PER_DRIVE && remainder > 0n; i += 1) {
    adl = await runLastResortAdlAfterInsuranceUnderfunded({
      adl: deps.adl,
      bankrupt: {
        positionId: row.positionId,
        userId: row.userId,
        marketId: row.marketId,
        side: row.side,
        uncoveredShortfall: 0n,
        size: remainder,
      },
      at: (deps.now ?? (() => new Date()))(),
    });
    if (adl.action !== 'reduced') break;
    remainder = await remainderNow();
  }
  const adlNote = startRemainder > 0n ? `; ADL paired ${formatAmount(startRemainder - remainder)} of ${formatAmount(startRemainder)}` : '';

  if (remainder > 0n && adl?.action === 'reduced') {
    return {
      positionId: row.positionId,
      outcome: 'partially_liquidated',
      reason: LIQUIDATION_ADL_CONTINUING,
      summary: `${label}: ${bookNote}${adlNote}; ${formatAmount(remainder)} left for the next tick`,
    };
  }

  await rungs.finishMatched(row.positionId, rung.rungId);
  const closed = (await port.openSize(row.positionId)) == null;
  if (closed) await deps.attempts.markDone(rung.liquidationId);

  if (remainder > 0n && adl && adl.action === 'refused') {
    return {
      positionId: row.positionId,
      outcome: 'skipped_insurance_underfunded',
      reason: adl.code,
      summary: `${label}: ${bookNote}; the book did not take ${formatAmount(remainder)} within the insurance-widened bankruptcy price; last-resort ADL: ${adl.reason}`,
    };
  }
  return {
    positionId: row.positionId,
    outcome: closed ? 'liquidated' : 'partially_liquidated',
    reason: rung.plan.reason,
    summary: `${label}: ${bookNote}${adlNote}`,
  };
}
