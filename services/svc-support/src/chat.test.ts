import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { SupportTicket } from '@intafaced/contracts';
import { MemoryChatBook, SupportChat, type ChatProfileSource, type ChatSettings, type ChatTicketDesk } from './chat.js';
import type { StaffMember } from './desk-staff.js';
import { NO_CHAT_MAIL, type ChatMailPort } from './chat-email.js';

const SECRET = 'a'.repeat(64);
const key = () => randomBytes(32).toString('base64url');
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const AGENT = '33333333-3333-4333-8333-333333333333';

function staff(availability: StaffMember['availability'], userId = AGENT): StaffMember {
  return {
    userId,
    role: 'agent',
    appointedBy: AGENT,
    appointedAt: '2026-11-01T00:00:00.000Z',
    availability,
    availabilitySetAt: null,
    lastHeartbeatAt: null,
  };
}

function world(
  overrides: Partial<ChatSettings> = {},
  profiles: Record<string, 'individual' | 'business'> = {},
  mail: ChatMailPort = NO_CHAT_MAIL,
) {
  const tickets: SupportTicket[] = [];
  const desk = {
    members: [staff('online')],
    async listStaff() {
      return this.members;
    },
    async createTicket(input: Parameters<ChatTicketDesk['createTicket']>[0]) {
      const prior = tickets.find((t) => (t as SupportTicket & { key: string }).key === input.clientRequestId);
      if (prior) return prior;
      const t = {
        id: randomUUID(),
        userId: input.userId,
        subject: input.subject,
        body: input.body,
        key: input.clientRequestId,
      } as unknown as SupportTicket;
      tickets.push(t);
      return t;
    },
    async assertDeskVisible() {},
  };
  const source: ChatProfileSource = { profileOf: async (id) => profiles[id] ?? null };
  let now = new Date('2026-11-07T08:00:00.000Z');
  const settings: ChatSettings = {
    rateLimit: 5,
    rateWindowSeconds: 60,
    identityTtlSeconds: 300,
    prechatFields: ['name', 'email'],
    addressKey: 'b'.repeat(64),
    retentionDays: 30,
    guestRateLimit: 3,
    guestRateWindowSeconds: 3600,
    claimSecret: SECRET,
    ...overrides,
  };
  const book = new MemoryChatBook();
  const chat = new SupportChat(
    book,
    desk,
    source,
    settings,
    async () => null,
    () => now,
    mail,
  );
  return { chat, book, desk, tickets, tick: (ms: number) => (now = new Date(now.getTime() + ms)) };
}

describe('whose chat it is', () => {
  const refused = { claim: 'refused', claimRefusal: 'support.chat_identity_invalid' };
  const prechat = { name: 'TEST Guest', email: 'guest@local-test.invalid' };

  it("another account's signed identity never becomes the owner: the chat stays the caller's own", async () => {
    const { chat } = world();
    const claim = chat.identityToken(BOB).token;
    const { session } = await chat.open(ALICE, { clientKey: key(), identity: claim, message: 'hello' });
    expect(session).toMatchObject({ identity: 'account', ...refused });
    expect((await chat.deskPoll({ sessionId: session.id, after: 0 })).session.userId).toBe(ALICE);
  });

  it("an altered, unsigned or expired identity names nobody: the chat is a guest's", async () => {
    const { chat, tick } = world({ guestRateLimit: 10 });
    const claim = chat.identityToken(BOB).token;
    const [payload, signature] = claim.split('.') as [string, string];
    const renamed = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, 'base64url').toString()), u: ALICE })).toString(
      'base64url',
    );
    const guestWith = async (identity: string) => {
      const { session } = await chat.open(null, { clientKey: key(), identity, prechat, message: 'hello' });
      return { session, userId: (await chat.deskPoll({ sessionId: session.id, after: 0 })).session.userId };
    };

    expect((await chat.open(null, { clientKey: key(), identity: claim, message: 'hello' })).session).toMatchObject({
      identity: 'account',
      claim: 'verified',
    });
    for (const forged of [`${renamed}.${signature}`, payload, `${claim}.more`])
      expect(await guestWith(forged)).toMatchObject({ session: { identity: 'guest', ...refused }, userId: null });
    // The claim lives for the 300 seconds this desk set.
    tick(300_000);
    expect(await guestWith(claim)).toMatchObject({ session: { identity: 'guest', ...refused }, userId: null });
  });
});

describe('closing', () => {
  it('a closed chat is one request holding the transcript, and cannot be written to', async () => {
    const { chat, tickets } = world({}, { [ALICE]: 'business' });
    const { session } = await chat.open(ALICE, { clientKey: key(), message: 'hello' });
    await chat.accept(AGENT, session.id);
    await chat.reply(AGENT, { sessionId: session.id, clientMessageId: 'r-000001', body: 'hi, how can I help?' });
    const closed = await chat.close({ userId: ALICE }, session.id);
    const again = await chat.close({ userId: ALICE }, session.id);
    expect(tickets).toHaveLength(1);
    expect(closed.ticketId).toBe(tickets[0]!.id);
    expect(again.ticketId).toBe(closed.ticketId);
    expect(tickets[0]!.userId).toBe(ALICE);
    expect(tickets[0]!.body).toContain('Customer: hello');
    expect(tickets[0]!.body).toContain('Operator: hi, how can I help?');
    const source = await chat.requestSource(AGENT, closed.ticketId!);
    expect(source).toMatchObject({ source: 'chat', sessionId: session.id, profileType: 'business', profileRead: 'read' });
    expect(source!.transcript.map((m) => m.body)).toEqual(['hello', 'hi, how can I help?']);
    await expect(chat.send({ userId: ALICE }, { sessionId: session.id, clientMessageId: 'm-000009', body: 'more' })).rejects.toMatchObject({
      code: 'support.chat_closed',
    });
    await expect(chat.continueByEmail({ userId: ALICE }, session.id)).rejects.toMatchObject({ code: 'support.chat_closed' });
  });
});
