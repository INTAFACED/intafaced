import { parseAmount } from '@intafaced/ledger-client';
import type { Queryable } from '@intafaced/db';
import { afterEach, describe, expect, it } from 'vitest';
import { scriptedSql } from '../scripted-sql.testkit.js';
import { countLinkUse, linkOverpaymentReason, setLinkOverpaymentSink, type LinkOverpaymentAlert } from './link-overpayment.js';

describe('linkOverpaymentReason', () => {
  const base = { usesBefore: 0, maxUses: 1, active: true, expired: false, invoiceStatus: 'sent', invoicePaymentId: null };
  it('owes the payer the link was opened for', () => {
    expect(linkOverpaymentReason(base, 'p1')).toBeNull();
    expect(linkOverpaymentReason({ ...base, maxUses: null, active: false, invoiceStatus: null }, 'p1')).toBeNull();
    expect(linkOverpaymentReason({ ...base, expired: true, invoiceStatus: null }, 'p1')).toBeNull();
    expect(linkOverpaymentReason({ ...base, invoiceStatus: 'paid', invoicePaymentId: 'p1' }, 'p1')).toBeNull();
  });
  it('names each way a link has nothing left to take', () => {
    expect(linkOverpaymentReason({ ...base, invoiceStatus: 'void', active: false }, 'p1')).toBe('invoice_void');
    expect(linkOverpaymentReason({ ...base, invoiceStatus: 'paid', invoicePaymentId: 'p0' }, 'p1')).toBe('invoice_paid');
    expect(linkOverpaymentReason({ ...base, usesBefore: 1 }, 'p1')).toBe('link_used_up');
    expect(linkOverpaymentReason({ ...base, active: false, invoiceStatus: null }, 'p1')).toBe('link_inactive');
    expect(linkOverpaymentReason({ ...base, expired: true }, 'p1')).toBe('invoice_link_expired');
  });
});

describe('countLinkUse', () => {
  afterEach(() => setLinkOverpaymentSink(null));
  const counted = (usesBefore: number) => ({
    merchant_id: 'm1',
    uses_before: usesBefore,
    max_uses: 1,
    active: true,
    expired: false,
    invoice_status: null,
    invoice_payment_id: null,
  });

  it('records a capture past the last use and raises the alert', async () => {
    const alerts: LinkOverpaymentAlert[] = [];
    setLinkOverpaymentSink((alert) => alerts.push(alert));
    const { sql, calls } = scriptedSql<Queryable>((call) => (call.text.includes('UPDATE pay.payment_links') ? [counted(1)] : []));
    await countLinkUse(sql, 'l1', { id: 'p1', amount: parseAmount('10'), currency: 'USDT' });
    expect(calls.filter((c) => c.text.includes('INSERT INTO pay.link_overpayments'))).toHaveLength(1);
    expect(alerts).toEqual([
      {
        paymentId: 'p1',
        linkId: 'l1',
        merchantId: 'm1',
        reason: 'link_used_up',
        usesBefore: 1,
        maxUses: 1,
        amount: '10',
        currency: 'USDT',
      },
    ]);
  });

  it('records nothing and raises nothing for the use the link still owed', async () => {
    const alerts: LinkOverpaymentAlert[] = [];
    setLinkOverpaymentSink((alert) => alerts.push(alert));
    const { sql, calls } = scriptedSql<Queryable>((call) => (call.text.includes('UPDATE pay.payment_links') ? [counted(0)] : []));
    await countLinkUse(sql, 'l1', { id: 'p1', amount: parseAmount('10'), currency: 'USDT' });
    expect(calls.some((c) => c.text.includes('link_overpayments'))).toBe(false);
    expect(alerts).toEqual([]);
  });

  it('keeps the record when the alert throws', async () => {
    setLinkOverpaymentSink(() => {
      throw new Error('log down');
    });
    const { sql, calls } = scriptedSql<Queryable>((call) => (call.text.includes('UPDATE pay.payment_links') ? [counted(1)] : []));
    await expect(countLinkUse(sql, 'l1', { id: 'p1', amount: parseAmount('10'), currency: 'USDT' })).resolves.toBeUndefined();
    expect(calls.filter((c) => c.text.includes('INSERT INTO pay.link_overpayments'))).toHaveLength(1);
  });
});
