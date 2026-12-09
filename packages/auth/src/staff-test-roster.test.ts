import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { StaffTestRosterError, parseStaffTestRoster, staffTestClaim } from './staff-test-roster.js';

// The roster the local and test stacks boot with: the labelled TEST value in the identity owner-values profile.
const profile = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../tooling/profiles/test-owner-values/identity.json', import.meta.url)), 'utf8'),
) as { values: Record<string, { value: string }> };
const STACK_ROSTER = profile.values.IDENTITY_STAFF_TEST_ROSTER!.value;

const role = (scopes: string[] = ['admin:read'], allow: string[] = ['staff:accounts:read:local']) => ({
  label: 'TEST role',
  sessionScopes: scopes,
  allow,
  deny: [],
});
const roster = (patch: Record<string, unknown> = {}) =>
  JSON.stringify({
    label: 'TEST roster',
    roles: { support: role(), compliance: role(), risk: role(), finance: role() },
    members: [{ email: 'local-test-staff-support@local-test.invalid', role: 'support' }],
    ...patch,
  });

function refusal(fn: () => unknown): StaffTestRosterError {
  try {
    fn();
  } catch (error) {
    if (error instanceof StaffTestRosterError) return error;
    throw error;
  }
  throw new Error('expected a StaffTestRosterError');
}

describe('a roster that breaks a rule refuses', () => {
  const cases: Array<[string, string]> = [
    ['not JSON', '{'],
    ['no TEST label on the roster', roster({ label: 'Staff roster' })],
    [
      'no TEST label on a role',
      roster({ roles: { support: { ...role(), label: 'Support' }, compliance: role(), risk: role(), finance: role() } }),
    ],
    ['a missing role', roster({ roles: { support: role(), compliance: role(), risk: role() } })],
    ['an unknown role', roster({ roles: { support: role(), compliance: role(), risk: role(), finance: role(), founder: role() } })],
    ['a money scope', roster({ roles: { support: role(['admin:treasury']), compliance: role(), risk: role(), finance: role() } })],
    ['a pay scope', roster({ roles: { support: role(['pay:refund']), compliance: role(), risk: role(), finance: role() } })],
    [
      'a production permission',
      roster({
        roles: { support: role(['admin:read'], ['staff:ledger:read:production']), compliance: role(), risk: role(), finance: role() },
      }),
    ],
    [
      'a permission outside the catalogue',
      roster({ roles: { support: role(['admin:read'], ['staff:all']), compliance: role(), risk: role(), finance: role() } }),
    ],
    ['a real-looking member email', roster({ members: [{ email: 'alice@intafaced.com', role: 'support' }] })],
    [
      'a member listed twice',
      roster({
        members: [
          { email: 'a@local-test.invalid', role: 'support' },
          { email: 'a@local-test.invalid', role: 'risk' },
        ],
      }),
    ],
    ['a member with no TEST role', roster({ members: [{ email: 'a@local-test.invalid', role: 'founder' }] })],
    ['an unknown field', roster({ extra: true })],
  ];
  it.each(cases)('%s', (_name, raw) => {
    expect(refusal(() => parseStaffTestRoster(raw, 'test')).code).toBe('identity.staff_test_roster_invalid');
  });
});

describe('the staff permissions a TEST session carries', () => {
  const stack = parseStaffTestRoster(STACK_ROSTER, 'test')!;

  it('support cannot read cards and finance can (J-ops-console-02 #3 needs a staff member without the cards permission)', () => {
    expect(staffTestClaim(stack, 'support')!.staffPermissions).not.toContain('cards:read');
    expect(staffTestClaim(stack, 'finance')!.staffPermissions).toContain('cards:read');
  });
});
