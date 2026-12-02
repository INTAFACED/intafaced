import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { describe, expect, it } from 'vitest';
import { BOOK_KEYS_MORE_THAN_ONE_PER_MARKET } from './account-mode.js';
import { checkCloseQuantity, planProportionalClose, proportionalCloseFigures } from './desk-quantity.js';
import { unrealizedPnl } from './liquidation-planner.js';

const SCALE = 10n ** 18n;

describe('proportional close', () => {
  it('a 40/60 split sums to the one-shot close, and the remainder keeps 60 percent of the margin', () => {
    const size = parseAmount('1');
    const entry = parseAmount('50000');
    const exit = parseAmount('51000');
    const margin = parseAmount('5000');
    const first = proportionalCloseFigures({
      side: 'long',
      size,
      closeQty: parseAmount('0.4'),
      entryPrice: entry,
      exitPrice: exit,
      margin,
      marginInitial: margin,
    });
    const second = proportionalCloseFigures({
      side: 'long',
      size: first.remainQty,
      closeQty: first.remainQty,
      entryPrice: entry,
      exitPrice: exit,
      margin: first.remainMargin,
      marginInitial: first.remainInitial,
    });
    const full = unrealizedPnl('long', size, entry, exit);
    expect(formatAmount((first.realizedPnl + second.realizedPnl) as Amount)).toBe(formatAmount(full));
    expect(formatAmount(first.realizedPnl)).toBe('400');
    expect(formatAmount(first.remainQty)).toBe('0.6');
    expect(formatAmount(first.remainMargin)).toBe('3000');
    expect(formatAmount(first.marginSlice)).toBe('2000');
    expect(formatAmount((first.marginSlice + second.marginSlice) as Amount)).toBe('5000');
  });

  it('a dusty split still sums to the full-close P&L to the last decimal', () => {
    const size = SCALE;
    const entry = 0n as Amount;
    const exit = 1n as Amount;
    const margin = SCALE;
    const full = unrealizedPnl('long', size, entry, exit);
    const half = (size / 2n) as Amount;
    const first = proportionalCloseFigures({
      side: 'long',
      size,
      closeQty: half,
      entryPrice: entry,
      exitPrice: exit,
      margin,
      marginInitial: margin,
    });
    const second = proportionalCloseFigures({
      side: 'long',
      size: first.remainQty,
      closeQty: first.remainQty,
      entryPrice: entry,
      exitPrice: exit,
      margin: first.remainMargin,
      marginInitial: first.remainInitial,
    });
    expect(full).toBe(1n);
    expect(first.realizedPnl + second.realizedPnl).toBe(full);
  });

  it('quantity equal to the size is the full close', () => {
    const plan = planProportionalClose({
      closeId: 'close:p',
      positionId: 'p',
      userId: 'u',
      side: 'long',
      size: parseAmount('1'),
      closeQty: parseAmount('1'),
      entryPrice: parseAmount('50000'),
      exitPrice: parseAmount('51000'),
      margin: parseAmount('5000'),
      marginInitial: parseAmount('5000'),
      marginAsset: 'USDT',
      releaseSequence: 1,
    });
    expect(plan.close).toBe(true);
    if (!plan.close) return;
    expect(plan.full).toBe(true);
    expect(formatAmount(plan.realizedPnl)).toBe('1000');
  });

  it('partial close whose loss exceeds the slice margin draws from the position margin before insurance (#12393)', () => {
    const plan = planProportionalClose({
      closeId: 'close:p:1',
      positionId: 'p',
      userId: 'u',
      side: 'long',
      size: parseAmount('10'),
      closeQty: parseAmount('5'),
      entryPrice: parseAmount('1000'),
      exitPrice: parseAmount('850'),
      margin: parseAmount('1000'),
      marginInitial: parseAmount('1000'),
      marginAsset: 'USDT',
      releaseSequence: 1,
    });
    expect(plan.close).toBe(true);
    if (!plan.close) return;
    expect(plan.full).toBe(false);
    expect(formatAmount(plan.realizedPnl)).toBe('-750');
    expect(formatAmount(plan.loss)).toBe('750');
    expect(formatAmount(plan.fromMargin)).toBe('750');
    expect(formatAmount(plan.fromInsurance)).toBe('0');
    expect(formatAmount(plan.residualRelease)).toBe('0');
    expect(formatAmount(plan.figures.remainMargin)).toBe('250');
    expect(formatAmount(plan.figures.marginSlice)).toBe('750');
    expect(plan.calls).toHaveLength(1);
    expect(plan.calls[0]).toMatchObject({
      recipe: 'futuresRealizeLoss',
      input: { fromMargin: '750', fromInsurance: '0' },
    });

    // Closing the remaining 5 flat later returns only the 250 left, never 500.
    const flatRest = planProportionalClose({
      closeId: 'close:p:2',
      positionId: 'p',
      userId: 'u',
      side: 'long',
      size: plan.figures.remainQty,
      closeQty: plan.figures.remainQty,
      entryPrice: parseAmount('1000'),
      exitPrice: parseAmount('1000'),
      margin: plan.figures.remainMargin,
      marginInitial: plan.figures.remainInitial,
      marginAsset: 'USDT',
      releaseSequence: 2,
    });
    expect(flatRest.close).toBe(true);
    if (!flatRest.close) return;
    expect(formatAmount(flatRest.fromMargin)).toBe('0');
    expect(formatAmount(flatRest.fromInsurance)).toBe('0');
    expect(formatAmount(flatRest.residualRelease)).toBe('250');
    expect(formatAmount(flatRest.figures.remainMargin)).toBe('0');

    // Closing the remaining 5 at the same 850 mark totals the one-shot full close (margin 1000, insurance 500).
    const lossRest = planProportionalClose({
      closeId: 'close:p:3',
      positionId: 'p',
      userId: 'u',
      side: 'long',
      size: plan.figures.remainQty,
      closeQty: plan.figures.remainQty,
      entryPrice: parseAmount('1000'),
      exitPrice: parseAmount('850'),
      margin: plan.figures.remainMargin,
      marginInitial: plan.figures.remainInitial,
      marginAsset: 'USDT',
      releaseSequence: 2,
    });
    expect(lossRest.close).toBe(true);
    if (!lossRest.close) return;
    expect(formatAmount(lossRest.fromMargin)).toBe('250');
    expect(formatAmount(lossRest.fromInsurance)).toBe('500');
    expect(formatAmount(lossRest.residualRelease)).toBe('0');
    expect(formatAmount((plan.fromMargin + lossRest.fromMargin) as Amount)).toBe('1000');
    expect(formatAmount((plan.fromInsurance + lossRest.fromInsurance) as Amount)).toBe('500');
  });

  it('handles short deep loss, loss beyond whole margin, small loss inside slice, and invalid inputs (#12393)', () => {
    const shortDeep = planProportionalClose({
      closeId: 'close:s:1',
      positionId: 's',
      userId: 'u',
      side: 'short',
      size: parseAmount('10'),
      closeQty: parseAmount('5'),
      entryPrice: parseAmount('1000'),
      exitPrice: parseAmount('1150'),
      margin: parseAmount('1000'),
      marginInitial: parseAmount('1000'),
      marginAsset: 'USDT',
      releaseSequence: 1,
    });
    expect(shortDeep.close).toBe(true);
    if (!shortDeep.close) return;
    expect(formatAmount(shortDeep.fromMargin)).toBe('750');
    expect(formatAmount(shortDeep.fromInsurance)).toBe('0');
    expect(formatAmount(shortDeep.residualRelease)).toBe('0');
    expect(formatAmount(shortDeep.figures.remainMargin)).toBe('250');

    // Loss (1500) exceeds whole position margin (1000): exhausts all 1000 margin first, then bills 500 to insurance.
    const beyondMargin = planProportionalClose({
      closeId: 'close:p:beyond',
      positionId: 'p',
      userId: 'u',
      side: 'long',
      size: parseAmount('10'),
      closeQty: parseAmount('5'),
      entryPrice: parseAmount('1000'),
      exitPrice: parseAmount('700'),
      margin: parseAmount('1000'),
      marginInitial: parseAmount('1000'),
      marginAsset: 'USDT',
      releaseSequence: 1,
    });
    expect(beyondMargin.close).toBe(true);
    if (!beyondMargin.close) return;
    expect(formatAmount(beyondMargin.fromMargin)).toBe('1000');
    expect(formatAmount(beyondMargin.fromInsurance)).toBe('500');
    expect(formatAmount(beyondMargin.residualRelease)).toBe('0');
    expect(formatAmount(beyondMargin.figures.remainMargin)).toBe('0');
    expect(formatAmount(beyondMargin.figures.marginSlice)).toBe('1000');

    // Small loss (100) fits inside the slice margin (500): releases 400 and leaves 500 on the remainder.
    const smallLoss = planProportionalClose({
      closeId: 'close:p:small',
      positionId: 'p',
      userId: 'u',
      side: 'long',
      size: parseAmount('10'),
      closeQty: parseAmount('5'),
      entryPrice: parseAmount('1000'),
      exitPrice: parseAmount('980'),
      margin: parseAmount('1000'),
      marginInitial: parseAmount('1000'),
      marginAsset: 'USDT',
      releaseSequence: 1,
    });
    expect(smallLoss.close).toBe(true);
    if (!smallLoss.close) return;
    expect(formatAmount(smallLoss.fromMargin)).toBe('100');
    expect(formatAmount(smallLoss.fromInsurance)).toBe('0');
    expect(formatAmount(smallLoss.residualRelease)).toBe('400');
    expect(formatAmount(smallLoss.figures.remainMargin)).toBe('500');

    // Failure branches: bad qty, non-positive exit price, negative margin, dust remainder.
    const base = {
      closeId: 'close:bad',
      positionId: 'p',
      userId: 'u',
      side: 'long' as const,
      size: parseAmount('10'),
      closeQty: parseAmount('5'),
      entryPrice: parseAmount('1000'),
      exitPrice: parseAmount('900'),
      margin: parseAmount('1000'),
      marginInitial: parseAmount('1000'),
      marginAsset: 'USDT',
      releaseSequence: 1,
    };
    expect(planProportionalClose({ ...base, closeQty: 0n })).toMatchObject({ close: false, code: 'trade.close_quantity_invalid' });
    expect(planProportionalClose({ ...base, closeQty: parseAmount('11') })).toMatchObject({
      close: false,
      code: 'trade.close_quantity_invalid',
    });
    expect(planProportionalClose({ ...base, exitPrice: 0n })).toMatchObject({ close: false, code: 'trade.close_quantity_invalid' });
    expect(planProportionalClose({ ...base, margin: -1n as Amount })).toMatchObject({
      close: false,
      code: 'trade.close_quantity_invalid',
    });
    expect(planProportionalClose({ ...base, size: 10n as Amount, closeQty: 9n as Amount, marginInitial: 1n as Amount })).toMatchObject({
      close: false,
      code: 'trade.close_quantity_margin_dust',
    });
  });

  it('invariant: partial close conserves margin and never draws insurance while position margin remains (#12393)', () => {
    const sides = ['long', 'short'] as const;
    const entry = parseAmount('1000');
    const exits = ['500', '700', '800', '850', '900', '950', '999', '1000', '1050', '1150', '1300', '1500'].map(parseAmount);
    const margins = ['0', '100', '500', '1000', '2500'].map(parseAmount);
    const size = parseAmount('10');
    const closeQtys = ['1', '3', '5', '7', '10'].map(parseAmount);

    for (const side of sides) {
      for (const exitPrice of exits) {
        for (const margin of margins) {
          for (const closeQty of closeQtys) {
            const plan = planProportionalClose({
              closeId: 'close:inv',
              positionId: 'p',
              userId: 'u',
              side,
              size,
              closeQty,
              entryPrice: entry,
              exitPrice,
              margin,
              marginInitial: parseAmount('1000'),
              marginAsset: 'USDT',
              releaseSequence: 1,
            });
            expect(plan.close).toBe(true);
            if (!plan.close) continue;
            expect(plan.fromMargin >= 0n).toBe(true);
            expect(plan.fromInsurance >= 0n).toBe(true);
            expect(plan.residualRelease >= 0n).toBe(true);
            expect(plan.figures.remainMargin >= 0n).toBe(true);
            expect(plan.fromMargin + plan.fromInsurance).toBe(plan.loss);
            expect(plan.fromMargin + plan.residualRelease + plan.figures.remainMargin).toBe(margin);
            expect(plan.figures.marginSlice + plan.figures.remainMargin).toBe(margin);
            expect(plan.fromMargin + plan.residualRelease).toBe(plan.figures.marginSlice);
            if (plan.loss <= margin) {
              expect(plan.fromInsurance).toBe(0n);
            }
            if (plan.fromInsurance > 0n) {
              expect(plan.fromMargin).toBe(margin);
              expect(plan.figures.remainMargin).toBe(0n);
              expect(plan.residualRelease).toBe(0n);
            }
          }
        }
      }
    }
  });

  it('refuses zero, negative, above size, off-step, and an unset lot', () => {
    const size = parseAmount('1');
    const lot = parseAmount('0.0001');
    expect(checkCloseQuantity({ quantity: 0n, size, lotSize: lot }).ok).toBe(false);
    expect(checkCloseQuantity({ quantity: -1n as Amount, size, lotSize: lot })).toMatchObject({
      code: 'trade.close_quantity_invalid',
    });
    expect(checkCloseQuantity({ quantity: parseAmount('2'), size, lotSize: lot })).toMatchObject({
      code: 'trade.close_quantity_exceeds_size',
    });
    expect(checkCloseQuantity({ quantity: parseAmount('0.00015'), size, lotSize: lot })).toMatchObject({
      code: 'trade.close_quantity_lot_step',
    });
    expect(checkCloseQuantity({ quantity: parseAmount('0.4'), size, lotSize: null })).toMatchObject({
      code: 'trade.lot_size_unset',
    });
  });
});

describe('the book keys a side', () => {
  it('the open unique index includes side, so hedge is a real mode', () => {
    const sql = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle', '0003_trade_futures_positions.sql'),
      'utf8',
    );
    expect(sql).toMatch(/positions_open_unique_idx"[\s\S]*"side"/);
    expect(BOOK_KEYS_MORE_THAN_ONE_PER_MARKET).toBe(true);
  });
});
