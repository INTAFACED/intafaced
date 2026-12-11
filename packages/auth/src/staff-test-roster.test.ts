import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseStaffTestRoster, staffTestClaim } from './staff-test-roster.js';

const profile = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../tooling/profiles/test-owner-values/identity.json', import.meta.url)), 'utf8'),
) as { values: Record<string, { value: string }> };
const STACK_ROSTER = profile.values.IDENTITY_STAFF_TEST_ROSTER!.value;








describe('the staff permissions a TEST session carries', () => {
  const stack = parseStaffTestRoster(STACK_ROSTER, 'test')!;

  it('support cannot read cards and finance can (J-ops-console-02 #3 needs a staff member without the cards permission)', () => {
    expect(staffTestClaim(stack, 'support')!.staffPermissions).not.toContain('cards:read');
    expect(staffTestClaim(stack, 'finance')!.staffPermissions).toContain('cards:read');
  });

});

