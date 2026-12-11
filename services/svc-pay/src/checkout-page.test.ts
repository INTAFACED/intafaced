import { describe, expect, it } from 'vitest';
import { renderCheckoutPage, stateForError } from './checkout-page.js';

function payErr(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}








describe('stateForError', () => {
  it('maps only codes it has a page for, and falls to error otherwise', () => {
    expect(stateForError(payErr('pay.link_not_found', '')).kind).toBe('not_found');
    expect(stateForError(payErr('pay.link_inactive', '   ')).kind).toBe('not_found');
    const told = stateForError(payErr('pay.link_inactive', 'Closed for the day'));
    expect(told).toEqual({ kind: 'inactive', message: 'Closed for the day' });
    expect(renderCheckoutPage(told).html).toContain('Closed for the day');
    const nasty = stateForError(payErr('pay.link_inactive', '<script>alert(1)</script>'));
    const nastyHtml = renderCheckoutPage(nasty).html;
    expect(nastyHtml).toContain('&lt;script&gt;');
    expect(nastyHtml).not.toContain('<script>');
    expect(stateForError(payErr('pay.link_expired', '')).kind).toBe('expired');
    expect(stateForError(payErr('pay.link_exhausted', '')).kind).toBe('exhausted');
    expect(stateForError(payErr('pay.link_payment_waiting', '')).kind).toBe('payment_waiting');
    expect(stateForError(payErr('pay.checkout_busy', '')).kind).toBe('busy');
    expect(stateForError(payErr('pay.checkout_rail_not_live', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.checkout_rails_unset', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.psp_unset', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.routing_no_rail', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.routing_approval_rate_unset', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.merchant_inactive', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.kyb_required', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.merchant_pricing_invalid', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.fee_bps_unset', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.merchant_not_found', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.rail_unknown', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.rail_capability', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.sandbox_rail_refused', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.rail_not_live', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.kyb_operator_required', '')).kind).toBe('error');
    expect(stateForError(payErr('pay.kyb_invalid', '')).kind).toBe('error');
    expect(stateForError(payErr('pay.psp_mode_required', '')).kind).toBe('error');
    expect(stateForError(payErr('pay.rail_declined', '')).kind).toBe('error');
    expect(stateForError(payErr('pay.something_new', '')).kind).toBe('error');
    expect(stateForError(new Error('boom')).kind).toBe('error');
  });
});

