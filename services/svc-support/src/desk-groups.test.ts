import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken, type Scope } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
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
const FOUNDER = '77777777-7777-4777-8777-777777777777';
const CUSTOMER = '11111111-1111-4111-8111-111111111111';
const SESSION = '66666666-6666-4666-8666-666666666666';

async function ctx(userId: string, more: readonly Scope[] = []): Promise<Context> {
  const { token } = await issueAccessToken(
    { userId, sessionId: SESSION, scopes: ['support:ops', 'support:read', ...more], tier: 'none', mfa: true },
    authConfig,
  );
  return { principal: await verifyAccessToken(token, authConfig), service: null, region: 'DE', requestId: 'req-groups' };
}

async function desk(allGroupsRoles: StaffRole[] = []) {
  const groups = new MemoryGroupBook();
  const staff = new MemoryStaffBook();
  const support = new SupportService(undefined, staff, undefined, groups, allGroupsRoles);
  const router = createSupportRouter(support, undefined, support);
  const as = async (userId: string) => router.createCaller(await ctx(userId));
  const lead = await as(LEAD);
  await router
    .createCaller(await ctx(FOUNDER, ['admin:write']))
    .staffAppoint({ userId: LEAD, role: 'lead', idempotencyKey: 'appoint-lead-1' });
  await lead.staffAppoint({ userId: AGENT_A, role: 'agent', idempotencyKey: 'appoint-agent-a' });
  await lead.staffAppoint({ userId: AGENT_B, role: 'agent', idempotencyKey: 'appoint-agent-b' });
  const ticket = (subject: string) => support.createTicket({ userId: CUSTOMER, category: 'account', subject, body: 'Help me please' });
  return { support, groups, staff, as, lead, ticket };
}

async function twoGroups() {
  const d = await desk();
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

  // Catches: an agent acting as a lead (appointing staff, editing groups); the recorded answers replay only a few of these doors.
  it('an agent does none of the things only a lead may do', async () => {
    const d = await twoGroups();
    const lead = (await d.staff.list()).filter((s) => s.role === 'lead');
    const acts = [
      () =>
        d.support.appointStaff({ actorId: AGENT_A, runsTheHouse: true, userId: AGENT_A, role: 'lead', idempotencyKey: 'agent-appoints-1' }),
      () => d.support.addGroupMember({ actorId: AGENT_A, groupId: d.two.id, userId: AGENT_A }),
    ];
    for (const act of acts) await expect(act()).rejects.toMatchObject({ code: 'support.not_lead' });
    expect((await d.staff.list()).filter((s) => s.role === 'lead')).toEqual(lead);
  });

  // Catches: whoever asks first running the desk, while nobody has been named to it yet.
  it('the first lead is named by a founder, and by nobody else on the desk', async () => {
    const staff = new MemoryStaffBook();
    const router = createSupportRouter(new SupportService(undefined, staff));
    const first = { userId: AGENT_A, role: 'lead' as const, idempotencyKey: 'names-themselves-1' };
    await expect(router.createCaller(await ctx(AGENT_A)).staffAppoint(first)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await staff.list()).toEqual([]);
    await router.createCaller(await ctx(FOUNDER, ['admin:write'])).staffAppoint({ ...first, idempotencyKey: 'founder-names-1' });
    expect(await staff.get(AGENT_A)).toMatchObject({ role: 'lead', appointedBy: FOUNDER });
  });

  it("an agent opens a request of their own group, and another group's reads as not found", async () => {
    const d = await twoGroups();
    await expect((await d.as(AGENT_B)).get({ ticketId: d.inTwo.id })).resolves.toMatchObject({ id: d.inTwo.id });
    await expect((await d.as(AGENT_A)).get({ ticketId: d.inTwo.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
