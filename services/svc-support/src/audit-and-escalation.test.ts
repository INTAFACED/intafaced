import { describe, expect, it } from 'vitest';
import type { AccountState } from '@intafaced/contracts';
import type { AccountStateSource } from './account-state.js';
import { listPlatformKb } from './kb-catalog.js';
import { MemorySupportStore } from './store.js';
import { SupportService } from './support-service.js';
import { withTestCommentCap } from './comment-cap.fixture.js';

const USER = '11111111-1111-4111-8111-111111111111';
const OP = '33333333-3333-4333-8333-333333333333';

class FixedAccountState implements AccountStateSource {
  calls: string[] = [];
  constructor(private readonly state: AccountState | null) {}
  async stateOf(userId: string): Promise<AccountState | null> {
    this.calls.push(userId);
    return this.state;
  }
}

const frozen: AccountState = { userId: USER, status: 'frozen', kycTier: 'basic' };

function desk(accounts: AccountStateSource = new FixedAccountState(frozen)) {
  const store = new MemorySupportStore();
  return { store, accounts, support: withTestCommentCap(store, accounts) };
}

async function openTicket(support: SupportService) {
  return support.createTicket({ userId: USER, category: 'account', subject: 'S', body: 'B' });
}

describe('escalation carries its case file', () => {
  it('cites the account state, the KB articles relied on, and the conversation', async () => {
    const { support } = desk();
    const t = await openTicket(support);
    await support.comment({ userId: USER, ticketId: t.id, body: 'card ending 4321 declined' });
    const article = listPlatformKb()[0]!;

    const file = await support.escalate({
      operatorId: OP,
      ticketId: t.id,
      reason: 'account_state',
      summary: 'Frozen account blocking a withdrawal.',
      citedArticleIds: [article.id],
    });

    expect(file.grounding).toMatchObject({ status: 'read', state: frozen });
    expect(file.citations.map((c) => c.kind).sort()).toEqual(['account_state', 'kb_article', 'ticket_comment']);
    // Every citation is a ref plus a digest. None of them is content.
    for (const c of file.citations) expect(c.digest).toMatch(/^[0-9a-f]{64}$/);
    // No cited content either: not the comment, and not its card digits outside the random ids and digests, whose hex can
    // hold "4321" by chance (a ticket id ending 6c843211 did once).
    expect(JSON.stringify(file)).not.toContain('card ending');
    expect(JSON.stringify(file).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{64}/g, '')).not.toContain(
      '4321',
    );
  });
});
