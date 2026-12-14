import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AccountFreezeView, type AccountFreezeViewProps } from './support-account-freeze';

const T1 = '22222222-2222-4222-8222-222222222222';
const OP = '11111111-1111-4111-8111-111111111111';
const AUDIT = '44444444-4444-4444-8444-444444444444';
const html = (over: Partial<AccountFreezeViewProps> = {}) =>
  renderToStaticMarkup(
    <AccountFreezeView
      ticket={{ id: T1, status: 'open' }}
      records={{ asOf: '2026-12-14T12:00:00.000Z', freezes: { kind: 'ok', data: [] } }}
      reading={false}
      reason=""
      armed={false}
      busy={false}
      outcome={null}
      onRead={() => undefined}
      onReason={() => undefined}
      onArm={() => undefined}
      onSend={() => undefined}
      {...over}
    />,
  );

describe('J-support-public-20 #7 asks to freeze the customer’s account from the request', () => {
  it('offers the freeze on an open request, armed only once a reason is written', () => {
    const blank = html();
    expect(blank).toContain('aria-label="Account freeze"');
    expect(blank).toMatch(/<button[^>]*disabled=""[^>]*>Ask to freeze the account</);
    expect(html({ reason: 'TEST account taken over' })).not.toMatch(/<button[^>]*disabled=""[^>]*>Ask to freeze the account</);
  });

  it('confirms before it sends, and says funds are not moved', () => {
    const markup = html({ reason: 'TEST account taken over', armed: true });
    expect(markup).toContain('Yes, freeze the account');
    expect(markup).toContain('Their funds are not moved');
  });

  it('shows the audit rows svc-identity recorded for this request', () => {
    const markup = html({
      records: {
        asOf: '2026-12-14T12:00:00.000Z',
        freezes: {
          kind: 'ok',
          data: [
            {
              id: AUDIT,
              ticketId: T1,
              operatorId: OP,
              reason: 'TEST account taken over',
              restrictionSet: true,
              recordedAt: '2026-12-14T11:59:00.000Z',
            },
          ],
        },
      },
    });
    expect(markup).toContain(`data-audit="${AUDIT}"`);
    expect(markup).toContain('Trading restricted');
    expect(markup).toContain('TEST account taken over');
  });

  it('a closed request offers no freeze', () => {
    const markup = html({ ticket: { id: T1, status: 'closed' }, reason: 'x' });
    expect(markup).toContain('account-freeze-closed');
    expect(markup).not.toContain('Ask to freeze the account');
  });
});
