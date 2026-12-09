import { describe, expect, it } from 'vitest';
import { renderCheckoutPage, stateForError } from './checkout-page.js';

/**
 * THE PUBLIC CHECKOUT SURFACE.
 *
 * No database and no ledger here — the service is a stub, because what this file
 * is about is what an ANONYMOUS BROWSER can see, send, and be told. Every test
 * is one of the four ways a hosted checkout goes wrong:
 *
 *   1. It renders something it should not — merchant internals, a rail id, an
 *      unescaped merchant label.
 *   2. It accepts something it should not — a client-supplied amount on a
 *      fixed-amount link, a rail name, a repeated field it reads differently
 *      from the layer behind it.
 *   3. It says something untrue — a payment "cancelled" when the money is in
 *      flight, or "try again" when retrying can never work.
 *   4. It can be framed, cached, or scripted into.
 */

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
    // A posture refusal and a suspended merchant land on the same page: telling
    // an anonymous payer which one it is discloses our rail estate.
    expect(stateForError(payErr('pay.checkout_rail_not_live', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.checkout_rails_unset', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.psp_unset', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.routing_no_rail', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.routing_approval_rate_unset', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.merchant_inactive', '')).kind).toBe('unavailable');
    // Layer B money-door refuse — hosted HTML must not 500 a live KYB gap.
    expect(stateForError(payErr('pay.kyb_required', '')).kind).toBe('unavailable');
    // Remaining live-acquiring refuses that still 500'd after #1808.
    expect(stateForError(payErr('pay.merchant_pricing_invalid', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.fee_bps_unset', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.merchant_not_found', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.rail_unknown', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.rail_capability', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.sandbox_rail_refused', '')).kind).toBe('unavailable');
    expect(stateForError(payErr('pay.rail_not_live', '')).kind).toBe('unavailable');
    // Operator stub decide is not a checkout money door — do not over-map.
    expect(stateForError(payErr('pay.kyb_operator_required', '')).kind).toBe('error');
    expect(stateForError(payErr('pay.kyb_invalid', '')).kind).toBe('error');
    expect(stateForError(payErr('pay.psp_mode_required', '')).kind).toBe('error');
    // Per-payment rail decline is not "merchant cannot take payment" — a
    // payment was started; unavailable copy would lie.
    expect(stateForError(payErr('pay.rail_declined', '')).kind).toBe('error');
    // Anything unrecognised is a 500, never a friendlier-looking state — the
    // friendly-looking states are the ones that imply money moved.
    expect(stateForError(payErr('pay.something_new', '')).kind).toBe('error');
    expect(stateForError(new Error('boom')).kind).toBe('error');
  });
});
