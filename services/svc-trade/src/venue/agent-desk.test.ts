import { describe, expect, it, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { parseAmount } from '@intafaced/ledger-client/money';
import type { UserVenue } from '@intafaced/venue-contracts';
import { InMemoryAgentAccountStore, NO_LIMITS } from './agent-account-store.js';
import { InMemoryAgentConnectionStore } from './agent-connection-store.js';
import { InMemoryAgentDeskAuditStore } from './agent-desk-store.js';
import { AgentDesk } from './agent-desk.js';
import type { AgentKeyCallReader, AgentKeyReader } from './agent-key-read-client.js';

const USER = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const KEY = '33333333-3333-4333-8333-333333333333';
const FOUNDER = { userId: '55555555-5555-4555-8555-555555555555' } as Principal;
const T0 = new Date('2026-11-14T01:00:00Z');

async function setup(opts: { keys?: AgentKeyReader; calls?: AgentKeyCallReader; venue?: UserVenue | null } = {}) {
  const accounts = new InMemoryAgentAccountStore();
  const connections = new InMemoryAgentConnectionStore();
  const audit = new InMemoryAgentDeskAuditStore();
  await accounts.insertOnce(
    {
      userId: USER,
      accountId: ACCOUNT,
      venueId: 'test-venue',
      owner: '0xabc',
      subAccount: '0xsub',
      name: 'agent-1',
      asset: 'USDC',
      cap: parseAmount('200'),
      limits: NO_LIMITS,
      agentAddress: '0xagent',
      fundAmount: parseAmount('100'),
      status: 'open',
      createdAt: T0,
      openedAt: T0,
      closedAt: null,
    },
    {
      userId: USER,
      accountId: ACCOUNT,
      moveId: ACCOUNT,
      direction: 'into_sub_account',
      amount: parseAmount('100'),
      state: 'done',
      createdAt: T0,
    },
  );
  await connections.connectOnce({ keyId: KEY, userId: USER, accountId: ACCOUNT, createdAt: T0, endedAt: null });
  const venue =
    opts.venue === undefined
      ? ({
          venue: { id: 'test-venue', displayName: 'TEST venue', test: true },
          balances: async () => ({
            value: [{ asset: 'USDC', free: parseAmount('80'), locked: parseAmount('20'), total: parseAmount('100') }],
          }),
        } as unknown as UserVenue)
      : opts.venue;
  const off = vi.fn(async () => undefined);
  const desk = new AgentDesk({
    byItself: { off },
    connections,
    accounts,
    audit,
    keys: opts.keys ?? { read: async (_u, keyId) => ({ state: 'found', keyId, kind: 'agent', scopes: ['trade:write'], revoked: false }) },
    calls: opts.calls ?? {
      calls: async (_u, keyId) => ({
        state: 'found',
        keyId,
        asOf: T0.toISOString(),
        calls: [
          {
            requestId: 'r1',
            method: 'POST',
            path: '/api/v1/venue/agent-accounts/orders',
            status: 200,
            errorCode: null,
            outsideIpList: false,
            at: T0.toISOString(),
          },
        ],
      }),
    },
    venue: venue ? async () => venue : null,
    now: () => T0,
  });
  return { desk, connections, audit, off };
}

describe('AgentDesk (J-agents-21 #15)', () => {
  it('quarantine ends the connection and writes one audit row naming the founder and the reason; a repeat reads it back', async () => {
    const { desk, connections, audit, off } = await setup();
    const first = await desk.quarantine(FOUNDER, { keyId: KEY, reason: 'TEST suspicious calls', requestId: 'agents-desk:q:1' });
    expect(first.replayed).toBe(false);
    expect(first.quarantine).toMatchObject({ operatorId: FOUNDER.userId, reason: 'TEST suspicious calls', keyId: KEY, userId: USER });
    expect(await connections.active(KEY)).toBeNull();
    // Catches: an order of that key that was decided before the quarantine and leaves after it.
    expect(off).toHaveBeenCalledWith(USER, { sender: 'assistant', id: KEY });
    const again = await desk.quarantine(FOUNDER, { keyId: KEY, reason: 'another reason', requestId: 'agents-desk:q:2' });
    expect(again.replayed).toBe(true);
    expect(again.quarantine.reason).toBe('TEST suspicious calls');
    expect(audit.rows).toHaveLength(1);
    const [row] = (await desk.connections()).rows;
    expect(row?.quarantine).toMatchObject({ operatorId: FOUNDER.userId, reason: 'TEST suspicious calls' });
    expect(row?.endedAt).toBe(T0.toISOString());
    expect((await desk.audit()).rows).toHaveLength(1);
  });
});
