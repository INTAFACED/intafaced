import { describe, expect, it } from 'vitest';
import type { AccountState } from '@intafaced/contracts';
import type { AccountStateSource } from './account-state.js';
import { listPlatformKb } from './kb-catalog.js';
import { MemorySupportStore, type SupportStore } from './store.js';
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
    for (const c of file.citations) expect(c.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(file)).not.toContain('card ending');
    expect(JSON.stringify(file).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{64}/g, '')).not.toContain(
      '4321',
    );
  });

  it('a crash after the case file and before the trail leaves neither', async () => {
    const base = new MemorySupportStore();
    const store: SupportStore = {
      createTicket: (i) => base.createTicket(i),
      createTicketOnce: (i) => base.createTicketOnce(i),
      listByUser: (u, options) => base.listByUser(u, options),
      openIdsByUser: (u) => base.openIdsByUser(u),
      listAll: () => base.listAll(),
      findById: (id) => base.findById(id),
      addComment: (i) => base.addComment(i),
      listComments: (id) => base.listComments(id),
      setStatus: (i) => base.setStatus(i),
      claimTicket: (i) => base.claimTicket(i),
      releaseTicket: (i) => base.releaseTicket(i),
      assignTicket: (i) => base.assignTicket(i),
      appendEvent: (i) => base.appendEvent(i),
      listEvents: (id) => base.listEvents(id),
      putCaseFile: (c) => base.putCaseFile(c),
      putCaseFileWithEscalated: async () => {
        throw new Error('simulated crash mid-escalation');
      },
      latestCaseFile: (id) => base.latestCaseFile(id),
      listPublishedKb: () => base.listPublishedKb(),
      getPublishedKb: (id) => base.getPublishedKb(id),
      listKbVersions: (id) => base.listKbVersions(id),
      putKbRevision: (i) => base.putKbRevision(i),
      closeByOwner: (i) => base.closeByOwner(i),
      rateByOwner: (i) => base.rateByOwner(i),
      readRating: (i) => base.readRating(i),
      listRatings: () => base.listRatings(),
      setKbAudience: (input) => base.setKbAudience(input),
      listKbAudienceChanges: (id) => base.listKbAudienceChanges(id),
      setAttachmentScanState: (input) => base.setAttachmentScanState(input),
      listScanningAttachments: (limit) => base.listScanningAttachments(limit),
      listAttachmentsFor: (ticketId, limit) => base.listAttachmentsFor(ticketId, limit),
      listRatedTicketIdsFor: (userId) => base.listRatedTicketIdsFor(userId),
      readReceipt: (procedure, actorId, clientRequestId) => base.readReceipt(procedure, actorId, clientRequestId),
      recordAttachment: (i) => base.recordAttachment(i),
      readAttachment: (i) => base.readAttachment(i),
      recordKbFeedback: (i) => base.recordKbFeedback(i),
      mergeTickets: (i) => base.mergeTickets(i),
      previewMerge: (i) => base.previewMerge(i),
      findMergeBySource: (id) => base.findMergeBySource(id),
      listKbFeedbackSummary: (limit) => base.listKbFeedbackSummary(limit),
      recordSearchMiss: (input) => base.recordSearchMiss(input),
      listSearchMisses: (limit) => base.listSearchMisses(limit),
      listKbUse: () => base.listKbUse(),
      hasSearchClick: (clientRequestId) => base.hasSearchClick(clientRequestId),
      recordSearchClick: (input) => base.recordSearchClick(input),
      saveKbDraft: (input) => base.saveKbDraft(input),
      getKbDraft: (id, revision) => base.getKbDraft(id, revision),
      listKbHistory: (id) => base.listKbHistory(id),
      publishKbDraft: (input) => base.publishKbDraft(input),
    };
    const support = new SupportService(store, new FixedAccountState({ userId: USER, status: 'active', kycTier: 'basic' }));
    const t = await support.createTicket({
      userId: USER,
      category: 'account',
      subject: 'S',
      body: 'B',
    });
    await expect(support.escalate({ operatorId: OP, ticketId: t.id, reason: 'other', summary: 'Escalating now.' })).rejects.toThrow(
      /simulated crash/,
    );
    expect(await support.getCaseFile({ operatorId: OP, ticketId: t.id })).toBeNull();
    const trail = await support.listTicketEvents({ userId: USER, ticketId: t.id, asOperator: true, limit: 100 });
    expect(trail.filter((e) => e.kind === 'escalated')).toHaveLength(0);
  });
});
