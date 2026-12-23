import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readInfraProbes, recordInfraProbe } from './infra-journal.js';

describe('redactUrl', () => {
  const password = 's3cret';

  it('redacts URL, query-parameter, and keyword-DSN credentials before journalling', () => {
    const previous = process.env.INTAFACED_INFRA_JOURNAL;
    const directory = mkdtempSync(join(tmpdir(), 'db-redaction-'));
    process.env.INTAFACED_INFRA_JOURNAL = directory;
    try {
      recordInfraProbe({
        dependency: 'postgres',
        outcome: 'required-failed',
        target: `postgresql://ops:${password}@host/db?user=ops&password=${password}`,
        reason: `connection refused: postgres://ops:${password}@host/db?%70assword=${password} password='${password} tail'`,
      });
      const [probe] = readInfraProbes();
      expect(probe?.target.includes(password)).toBe(false);
      expect(probe?.reason.includes(password)).toBe(false);
      expect(probe?.reason.includes('tail')).toBe(false);
      expect(probe?.reason.includes('***')).toBe(true);
      expect(probe?.cause).toBe('refused-auth');
    } finally {
      if (previous === undefined) delete process.env.INTAFACED_INFRA_JOURNAL;
      else process.env.INTAFACED_INFRA_JOURNAL = previous;
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
