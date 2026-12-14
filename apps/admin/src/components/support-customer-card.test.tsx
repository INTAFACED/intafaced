import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SupportCustomerView } from '@/lib/support/types';
import { CustomerCardView, emptyLinkForm, type CustomerCardViewProps } from './support-customer-card';

const T1 = '22222222-2222-4222-8222-222222222222';
const OP = '11111111-1111-4111-8111-111111111111';
const view = (over: Partial<SupportCustomerView> = {}): SupportCustomerView => ({
  asOf: '2026-12-14T12:00:00.000Z',
  account: { kind: 'ok', data: { status: 'read', state: { userId: T1, status: 'active', kycTier: 1 } } as never },
  orders: { kind: 'ok', data: [] },
  links: { kind: 'ok', data: [] },
  ...over,
});
const html = (over: Partial<CustomerCardViewProps> = {}) =>
  renderToStaticMarkup(
    <CustomerCardView
      view={view()}
      reading={false}
      form={emptyLinkForm}
      linking={false}
      outcome={null}
      onRead={() => undefined}
      onField={() => undefined}
      onLink={() => undefined}
      {...over}
    />,
  );

describe('J-support-public-20 #1 the request links to the customer’s own order, withdrawal or deposit', () => {
  it('offers a control to link an order, a withdrawal or a deposit by its id', () => {
    const markup = html();
    expect(markup).toContain('aria-label="Link a record"');
    for (const kind of ['order', 'withdrawal', 'deposit']) expect(markup).toContain(`<option value="${kind}"`);
    expect(markup).toContain('Record id');
    expect(markup).toContain('Link to this request');
    expect(markup).toContain('already belongs to this customer');
  });

  it('sends nothing until a record id is written', () => {
    expect(html()).toMatch(/<button type="submit"[^>]*disabled=""/);
    expect(html({ form: { kind: 'withdrawal', recordId: 'withdraw:0xabc:1' } })).not.toMatch(/<button type="submit"[^>]*disabled=""/);
  });

  it('lists every record linked to the request, of each kind, and says when none is', () => {
    expect(html()).toContain('No order, withdrawal or deposit is linked to this request yet.');
    const links = [
      {
        ticketId: T1,
        kind: 'order' as const,
        recordId: 'order:0xabc:1',
        recoveryRequired: true,
        linkedBy: OP,
        linkedAt: '2026-12-14T11:00:00.000Z',
      },
      {
        ticketId: T1,
        kind: 'withdrawal' as const,
        recordId: 'withdraw:0xabc:2',
        recoveryRequired: false,
        linkedBy: OP,
        linkedAt: '2026-12-14T11:01:00.000Z',
      },
      {
        ticketId: T1,
        kind: 'deposit' as const,
        recordId: 'deposit:0xabc:3',
        recoveryRequired: false,
        linkedBy: OP,
        linkedAt: '2026-12-14T11:02:00.000Z',
      },
    ];
    const markup = html({ view: view({ links: { kind: 'ok', data: links }, orders: { kind: 'ok', data: ['order:0xabc:1'] } }) });
    for (const l of links) expect(markup).toContain(`data-record="${l.recordId}"`);
    expect(markup).toContain('marked for recovery');
    expect(markup).not.toContain('is linked to this request yet');
  });

  it('a refused link shows the service’s reason and no “Done”', () => {
    const markup = html({
      outcome: {
        ok: false,
        refusal: {
          title: 'That record is not this customer’s',
          body: 'b',
          next: 'Nothing was linked.',
          code: 'support.link_record_not_owned',
          changed: 'no',
        },
      },
    });
    expect(markup).toContain('data-code="support.link_record_not_owned"');
    expect(markup).not.toContain('Done');
  });

  it('a linked-records read that failed says so, never “none”', () => {
    const markup = html({
      view: view({
        links: { kind: 'failed', message: 'svc-support could not be read.', code: 'x', notBuilt: false, forbidden: false } as never,
      }),
    });
    expect(markup).toContain('customer-links-failed');
    expect(markup).not.toContain('is linked to this request yet');
  });
});
