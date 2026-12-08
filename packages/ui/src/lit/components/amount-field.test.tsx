// AmountField: the money box. A decimal string in and out, never a number; the unit beside the figure; what is
// available and the Max key under it; a refusal that is announced and marks it invalid.
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AmountField } from './amount-field.js';

const html = (el: React.ReactElement) => renderToStaticMarkup(el);
const none = () => undefined;

// Typing, pasting, leaving and Max run in a page: apps/customer/src/app/kit/volt-kit.render.test.tsx. The string work
// under them is ../../components/amount-input-logic.test.ts.
describe('AmountField', () => {
  it('is a decimal text box named by its label, with its unit beside the figure, never type="number"', () => {
    const out = html(<AmountField id="a" label="Amount to send" value="12.5" onChange={none} precision={2} unit="USDT" />);
    expect(out).toContain('<label for="a">Amount to send</label>');
    expect(out).toMatch(/<input id="a" type="text" inputMode="decimal" autoComplete="off"/);
    expect(out).toContain('value="12.5"');
    expect(out).toContain('<span data-part="unit">USDT</span>');
    expect(out).not.toContain('type="number"');
    expect(out).not.toContain('aria-invalid');
    expect(out).not.toContain('style=');
  });

  it('a disabled field disables its Max key too', () => {
    const out = html(<AmountField label="Amount" value="" onChange={none} precision={2} disabled max={{ label: 'Max', onSelect: none }} />);
    expect(out).toContain('disabled=""');
    expect(out).toMatch(/<button type="button" data-part="max" disabled="">Max<\/button>/);
  });
});
