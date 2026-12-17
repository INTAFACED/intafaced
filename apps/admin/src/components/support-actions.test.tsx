import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ActionReply } from '@/lib/support/browser';
import type { SupportKbView, SupportMacrosView, TicketExtrasView } from '@/lib/support/types';
import { TicketActionsView, emptyForm, type TicketActionsViewProps } from './support-ticket-actions';
import { TicketExtras } from './support-ticket-extras';
import { KbPanelView, emptyKbForm, kbEnglishText, type KbPanelViewProps } from './support-kb-panel';

const T1 = '22222222-2222-4222-8222-222222222222';
const U = '33333333-3333-4333-8333-333333333333';
const FORBIDDEN: ActionReply = {
  ok: false,
  refusal: {
    title: 'Your console session does not have support operations permission',
    body: 'b',
    next: 'Nothing was changed.',
    code: 'scope.denied',
    changed: 'no',
  },
};
const open = { id: T1, status: 'open' as const };
const MACRO = '44444444-4444-4444-8444-444444444444';
const macrosView = (signature: string | null, revision = signature === null ? 0 : 1): SupportMacrosView => ({
  asOf: '2026-10-29T12:00:00.000Z',
  macros: {
    kind: 'ok',
    data: [
      {
        id: MACRO,
        title: 'Card declined',
        shortcode: 'card',
        folder: 'Cards',
        body: 'About {{ticket.id}}',
        revision: 1,
        updatedBy: U,
        updatedAt: '2026-10-29T12:00:00.000Z',
      },
    ],
  },
  signature: { kind: 'ok', data: { signature, publicName: null, revision } },
});
const base = (over: Partial<TicketActionsViewProps> = {}): TicketActionsViewProps => ({
  ticket: open,
  form: emptyForm(open),
  armed: null,
  busy: false,
  outcome: null,
  onField: () => undefined,
  onArm: () => undefined,
  onSend: () => undefined,
  macros: macrosView(null),
  ...over,
});
const html = (over: Partial<TicketActionsViewProps> = {}) => renderToStaticMarkup(<TicketActionsView {...base(over)} />);

describe('ticket actions render for every founder', () => {
  it('never hides a control because of permission: nothing on the page mentions support:ops until the service answers', () => {
    expect(html()).not.toContain('support:ops');
    expect(html()).not.toContain('operations permission');
  });
});

describe('what the service answered', () => {
  it('a forbidden reply shows the support-operations message beside the control that was used, and no "Done"', () => {
    const markup = html({ outcome: { kind: 'reply', reply: FORBIDDEN } });
    expect(markup).toContain('Your console session does not have support operations permission');
    expect(markup).toContain('data-testid="reply-outcome"');
    expect(markup).not.toContain('Done');
    expect(markup).not.toContain('status-outcome');
  });
});

describe('case file and rating', () => {
  const extras = (over: Partial<TicketExtrasView> = {}): TicketExtrasView => ({
    asOf: '2026-10-17T05:00:00.000Z',
    caseFile: { kind: 'ok', data: null },
    rating: { kind: 'ok', data: null },
    ...over,
  });
  const markup = (e: TicketExtrasView | null, loading = false) => renderToStaticMarkup(<TicketExtras extras={e} loading={loading} />);

  it('a forbidden part is the support-operations message, not "none"', () => {
    const forbidden = {
      kind: 'failed',
      message: 'Your console session does not have support operations permission. More.',
      code: null,
      notBuilt: false,
      forbidden: true,
    } as const;
    const m = markup(extras({ caseFile: forbidden, rating: forbidden }));
    expect(m).toContain('Case file unavailable');
    expect(m).toContain('Rating unavailable');
    expect(m).toContain('support operations permission');
    expect(m).not.toContain('never escalated');
    expect(m).not.toContain('has not rated');
  });
});

describe('help articles panel', () => {
  const kb = (over: Partial<SupportKbView> = {}): SupportKbView => ({
    asOf: '2026-10-17T05:00:00.000Z',
    articles: {
      kind: 'ok',
      data: [
        {
          id: 'kb-account-access',
          titleKey: 'support.kb.account_access.title',
          bodyKey: 'support.kb.account_access.body',
          revision: 3,
          category: 'account',
        },
      ],
    },
    ...over,
  });
  const panel = (over: Partial<KbPanelViewProps> = {}) =>
    renderToStaticMarkup(
      <KbPanelView
        kb={kb()}
        loading={false}
        form={emptyKbForm}
        step={null}
        busy={false}
        outcome={null}
        onRefresh={() => undefined}
        onField={() => undefined}
        onEdit={() => undefined}
        onStep={() => undefined}
        onSend={() => undefined}
        {...over}
      />,
    );

  it('shows the English title next to each key and says new article text goes in the catalogue in the code', () => {
    const m = panel();
    expect(m).toContain('Sign-in and account access');
    expect(m).toContain('support.kb.account_access.title');
    expect(m).toContain('help catalogue in the code');
    expect(m).not.toMatch(/soon|yet|will be|coming/i);
    expect(kbEnglishText('support.kb.account_access.title')).toBe('Sign-in and account access');
    expect(kbEnglishText('support.kb.nope.title')).toBeNull();
    expect(kbEnglishText('toString')).toBeNull();
    const unknown = panel({
      kb: kb({
        articles: { kind: 'ok', data: [{ id: 'kb-x', titleKey: 'support.kb.nope.title', bodyKey: 'support.kb.nope.body', revision: 1 }] },
      }),
    });
    expect(unknown).toContain('No English text in the catalogue for this key');
  });
  it('a forbidden founder sees the reply beside the form, and the controls stay', () => {
    const m = panel({ outcome: FORBIDDEN });
    expect(m).toContain('support operations permission');
    expect(m).toContain('Review publish');
    expect(m).toContain('Unpublish');
  });
});
