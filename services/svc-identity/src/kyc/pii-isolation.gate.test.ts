import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { KycProfileDesk } from './profile.js';

const here = dirname(fileURLToPath(import.meta.url));
const serviceRoot = join(here, '../..');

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
