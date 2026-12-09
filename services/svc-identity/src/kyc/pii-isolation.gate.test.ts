import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KycProfileDesk } from './profile.js';

const here = dirname(fileURLToPath(import.meta.url));
const serviceRoot = join(here, '../..');

function walkTs(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walkTs(p, out);
    else if (name.endsWith('.ts') && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

describe('PII isolation gate (kyc_records)', () => {
  it('per-request profile submissions table keeps ciphertext and nonce, never plaintext PII columns (#6596)', () => {
    const migrationPath = join(serviceRoot, 'drizzle/20261203020237_kyc_profile_submissions.sql');
    expect(existsSync(migrationPath), 'per-request profile submissions migration must exist').toBe(true);
    const sql = readFileSync(migrationPath, 'utf8').toLowerCase();
    expect(sql).toContain('ciphertext');
    expect(sql).toContain('nonce');
    for (const banned of ['legal_name', 'full_name', 'date_of_birth', 'document_number', 'address_line', 'plaintext']) {
      expect(sql).not.toMatch(new RegExp(`"${banned}"`));
    }
    const methods = Object.getOwnPropertyNames(KycProfileDesk.prototype);
    expect(methods).not.toContain('get');
    expect(methods).toContain('getSubmissionFor');
  });
});
