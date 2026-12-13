import { describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { holdAgentKeyAction } from './agent-key-approvals.js';

const USER = '11111111-1111-4111-8111-111111111111';
const KEY = '22222222-2222-4222-8222-222222222222';
const HASH = `sha256:${'a'.repeat(64)}`;
const input = {
  userId: USER,
  keyId: KEY,
  action: 'pay.payout' as const,
  method: 'post',
  path: '/api/pay/trpc/settlement.payout',
  bodyHash: HASH,
};

function fakeSql(queue: unknown[][]) {
  const calls: Array<{ text: string; values: unknown[] }> = [];
  const fn = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push({ text: strings.join('?'), values });
    return queue[calls.length - 1] ?? [];
  };
  return { sql: fn as Sql, calls };
}

describe('holdAgentKeyAction (J-developer-15 #6)', () => {
  it("an agent key's attempt is refused auth.scope_denied, and no approval row is made", async () => {
    const { sql, calls } = fakeSql([[{ kind: 'agent' }]]);
    expect(await holdAgentKeyAction(sql, input)).toEqual({ held: true, refusal: 'auth.scope_denied' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.text).not.toContain('INSERT');
    expect(calls[0]?.text).toContain('revoked = false');
  });

  it("a person's own key is not held, and nothing is written", async () => {
    const { sql, calls } = fakeSql([[{ kind: 'personal' }]]);
    expect(await holdAgentKeyAction(sql, input)).toEqual({ held: false });
    expect(calls).toHaveLength(1);
  });

  it("a key that is not the user's live key refuses, and nothing is written", async () => {
    const { sql, calls } = fakeSql([[]]);
    await expect(holdAgentKeyAction(sql, input)).rejects.toMatchObject({ code: 'identity.key_not_found' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.text).toContain('revoked = false');
  });
});
