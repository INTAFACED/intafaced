/**
 * Founder invites: the pure half (generator, hashing, matching, env parsing).
 * The database half is register-founder.test.ts.
 */
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { canonicalInvite, hashInvite, parseInviteExpiry } from './founder-enrolment.js';

const here = dirname(fileURLToPath(import.meta.url));
const serviceDir = join(here, '..', '..');
const GROUPED = /^([A-Z2-7]{4}-){7}[A-Z2-7]{4}$/;

describe('generateFounderInvites', () => {
  it('the script prints two grouped codes plus the two env lines, and nothing else needs a network or a file', () => {
    const stdout = execFileSync(process.execPath, ['--import', 'tsx', 'scripts/founder-invites.ts'], {
      cwd: serviceDir,
      encoding: 'utf8',
      // No database, no secrets: it must not need the service environment.
      env: { PATH: process.env.PATH ?? '' },
    });
    const codes = stdout.match(/Invite \d: (\S+)/g)?.map((l) => l.split(': ')[1]!) ?? [];
    expect(codes).toHaveLength(2);
    for (const code of codes) expect(code).toMatch(GROUPED);
    const hashes = /^IDENTITY_FOUNDER_INVITE_HASHES=([0-9a-f]{64}),([0-9a-f]{64})$/m.exec(stdout);
    const expiry = /^IDENTITY_FOUNDER_INVITE_EXPIRES_AT=(\S+)$/m.exec(stdout);
    expect(hashes).not.toBeNull();
    expect(expiry).not.toBeNull();
    expect(hashInvite(canonicalInvite(codes[0]!))).toBe(hashes![1]);
    expect(hashInvite(canonicalInvite(codes[1]!))).toBe(hashes![2]);
    expect(parseInviteExpiry(expiry![1])!.getTime() - Date.now()).toBeGreaterThan(71 * 3_600_000);
    // The codes appear on the "Invite n:" lines, never on the env lines.
    for (const line of stdout.split('\n').filter((l) => l.startsWith('IDENTITY_'))) {
      for (const code of codes) expect(line).not.toContain(canonicalInvite(code));
    }
  });
});
