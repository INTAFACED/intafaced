import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import { describe, expect, it } from 'vitest';
import { planProportionalClose } from './desk-quantity.js';

describe('proportional close', () => {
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
});
