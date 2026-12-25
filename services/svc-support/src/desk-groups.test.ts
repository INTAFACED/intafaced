import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken, type Scope } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import type { AccountStateSource } from './account-state.js';
import { MemoryGroupBook } from './desk-groups.js';
import { MemoryStaffBook, type StaffRole } from './desk-staff.js';
import { createSupportRouter } from './router.js';
import { SupportService } from './support-service.js';

const authConfig = {
  secret: 'a-support-desk-groups-test-secret-long-enough-xx',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const LEAD = '33333333-3333-4333-8333-333333333333';
const AGENT_A = '44444444-4444-4444-8444-444444444444';
const AGENT_B = '55555555-5555-4555-8555-555555555555';
const CUSTOMER = '11111111-1111-4111-8111-111111111111';
const SESSION = '66666666-6666-4666-8666-666666666666';

async function ctx(userId: string, scopes: Scope[] = ['support:ops', 'support:read']): Promise<Context> {
  const { token } = await issueAccessToken({ userId, sessionId: SESSION, scopes, tier: 'none', mfa: true }, authConfig);
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-groups' };
}

async function desk(allGroupsRoles: StaffRole[] = [], accounts?: AccountStateSource) {
  const groups = new MemoryGroupBook();
  const staff = new MemoryStaffBook();
  const support = new SupportService(undefined, accounts, undefined, staff, null, undefined, groups, allGroupsRoles);
  const router = createSupportRouter(support, undefined, support);
  const as = async (userId: string) => router.createCaller(await ctx(userId));
  const lead = await as(LEAD);
  await lead.staffAppoint({ userId: LEAD, role: 'lead', idempotencyKey: 'appoint-lead-1' });
  await lead.staffAppoint({ userId: AGENT_A, role: 'agent', idempotencyKey: 'appoint-agent-a' });
  await lead.staffAppoint({ userId: AGENT_B, role: 'agent', idempotencyKey: 'appoint-agent-b' });
  const ticket = (subject: string) => support.createTicket({ userId: CUSTOMER, category: 'account', subject, body: 'Help me please' });
  return { support, groups, staff, router, as, lead, ticket };
}

async function twoGroups(accounts?: AccountStateSource) {
  const d = await desk([], accounts);
  const one = await d.lead.groupsSave({ name: 'Trading', idempotencyKey: 'group-trading-1' });
  const two = await d.lead.groupsSave({ name: 'Payments', idempotencyKey: 'group-payments-1' });
  await d.lead.groupsAddMember({ groupId: one.id, userId: AGENT_A });
  await d.lead.groupsAddMember({ groupId: two.id, userId: AGENT_B });
  const inOne = await d.ticket('In trading');
  const inTwo = await d.ticket('In payments');
  const loose = await d.ticket('Not in a group');
  await d.lead.ticketSetGroup({ ticketId: inOne.id, groupId: one.id });
  await d.lead.ticketSetGroup({ ticketId: inTwo.id, groupId: two.id });
  return { ...d, one, two, inOne, inTwo, loose };
}

describe('desk groups and visibility (SP-desk-04)', () => {
  it("a request nobody holds and no group owns is the lead's once any group exists", async () => {
    const { support, loose } = await twoGroups();
    await expect(support.assertDeskVisible(LEAD, loose.id)).resolves.toBeUndefined();
    await expect(support.assertDeskVisible(AGENT_A, loose.id)).rejects.toMatchObject({ code: 'support.not_found' });
    const open = await desk();
    const alone = await open.ticket('No groups yet');
    await expect(open.support.assertDeskVisible(AGENT_A, alone.id)).resolves.toBeUndefined();
  });

  // Catches: an agent acting as a lead (appointing staff, handing out requests, sharing a view, editing groups, setting somebody else's availability); the recorded answers replay only a few of these doors.
  it('an agent does none of the things only a lead may do', async () => {
    const d = await twoGroups();
    const lead = (await d.staff.list()).filter((s) => s.role === 'lead');
    const MINE = { field: 'category', op: 'eq', value: 'trading' };
    const acts = [
      () => d.support.appointStaff({ actorId: AGENT_A, userId: AGENT_A, role: 'lead', idempotencyKey: 'agent-appoints-1' }),
      () => d.support.assignTo({ operatorId: AGENT_A, assigneeId: AGENT_A, ticketId: d.inOne.id, idempotencyKey: 'agent-assigns-1' }),
      () => d.support.setStaffAvailability({ actorId: AGENT_A, userId: AGENT_B, availability: 'offline', reason: 'TEST' }),
      () =>
        d.support.saveDeskView({ actorId: AGENT_A, name: 'TEST shared', expectedRevision: 0, shared: true, filter: MINE, reason: 'TEST' }),
      () => d.support.addGroupMember({ actorId: AGENT_A, groupId: d.two.id, userId: AGENT_A }),
    ];
    for (const act of acts) await expect(act()).rejects.toMatchObject({ code: 'support.not_lead' });
    expect((await d.staff.list()).filter((s) => s.role === 'lead')).toEqual(lead);
  });

  it("an agent opens a request of their own group, and another group's reads as not found", async () => {
    const d = await twoGroups();
    await expect((await d.as(AGENT_B)).get({ ticketId: d.inTwo.id })).resolves.toMatchObject({ id: d.inTwo.id });
    await expect((await d.as(AGENT_A)).get({ ticketId: d.inTwo.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  // Catches: the account of a customer read by staff outside the request's group or by a customer, read for the wrong person, or read without a
  // trace; the types are the same either way, and the recorded answers replay only the reply.
  it("only staff who may see the request read its owner's account state, and each read leaves one row naming the reader", async () => {
    const asked: string[] = [];
    const d = await twoGroups({
      stateOf: async (userId) => {
        asked.push(userId);
        return { userId, status: 'active', kycTier: 'basic' };
      },
    });
    const looks = async () =>
      (await d.support.listTicketEvents({ userId: AGENT_B, ticketId: d.inTwo.id, asOperator: true, limit: 50 })).filter(
        (e) => e.kind === 'grounding_read',
      );
    const read = async (userId: string) => (await d.as(userId)).accountState({ ticketId: d.inTwo.id });

    await expect(read(AGENT_A)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const owner = d.router.createCaller(await ctx(CUSTOMER, ['support:read', 'support:write']));
    await expect(owner.accountState({ ticketId: d.inTwo.id })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(asked).toEqual([]);
    expect(await looks()).toEqual([]);

    await expect(read(AGENT_B)).resolves.toMatchObject({ status: 'read', state: { userId: CUSTOMER } });
    await read(AGENT_B);
    expect(asked).toEqual([CUSTOMER, CUSTOMER]);
    expect((await looks()).map((e) => [e.actorId, e.actorRole, e.note])).toEqual([
      [AGENT_B, 'operator', 'account_state:active'],
      [AGENT_B, 'operator', 'account_state:active'],
    ]);
  });
});
