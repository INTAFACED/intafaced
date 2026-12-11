import { describe, expect, it } from 'vitest';
import { amountCell, formatIndicativeAmount } from './crm-list';


describe('indicative amount', () => {
  it('shows the full value when it fits the column and a compact one, with the full value kept, when it would clip', () => {
    expect(amountCell({ amount: '1250000', currency: 'EUR' })).toEqual({ text: '€1,250,000', full: '€1,250,000', compact: false });
    expect(amountCell({ amount: '12500000', currency: 'EUR' })).toEqual({ text: '€12,500,000', full: '€12,500,000', compact: false });
    expect(amountCell({ amount: '125000000', currency: 'EUR' })).toEqual({ text: '€125M', full: '€125,000,000', compact: true });
    expect(amountCell({ amount: '1250000000', currency: 'EUR' })).toEqual({ text: '€1.3B', full: '€1,250,000,000', compact: true });
    expect(amountCell(null)).toEqual({ text: '—', full: '', compact: false });
  });
  it('keeps every digit of a stated contribution in the tooltip (#9837)', () => {
    expect(amountCell({ amount: '125000000.125', currency: 'EUR' }).full).toBe('€125,000,000.125');
    expect(amountCell({ amount: '1.000000000000000001', currency: 'EUR' }).full).toBe('€1.000000000000000001');
    expect(formatIndicativeAmount({ amount: '0.005', currency: 'GBP' })).toBe('£0.005');
  });
});


