import { describe, expect, it } from 'vitest';
import { opsAlertBusinessKey, opsAlertRuleDraftSchema } from './ops-alert-rules.js';

const draft = {
  name: 'Ledger postings stalled',
  folder: 'ledger',
  group: 'every-minute',
  signal: 'ledger.postings.count',
  condition: { operator: 'lt' as const },
  labels: { owner: 'founder' },
  reason: 'first rule',
};

describe('alert rule draft', () => {
  it('fails closed on missing data and on a failed check unless the rule says otherwise', () => {
    const parsed = opsAlertRuleDraftSchema.parse(draft);
    expect(parsed.noData).toBe('alerting');
    expect(parsed.execError).toBe('alerting');
  });

  it('keeps a threshold a decimal string, never a number', () => {
    expect(opsAlertRuleDraftSchema.safeParse({ ...draft, condition: { operator: 'gt', threshold: 5 } }).success).toBe(false);
    expect(opsAlertRuleDraftSchema.safeParse({ ...draft, condition: { operator: 'gt', threshold: '5.25' } }).success).toBe(true);
  });
});

describe('alert rule', () => {
  it('builds the business key from the stored epoch, and an open and its resolve never share one', () => {
    expect(opsAlertBusinessKey('opened', 'r', 'abc', 3)).toBe('ops:alert:opened:r:abc:3');
    expect(opsAlertBusinessKey('resolved', 'r', 'abc', 3)).not.toBe(opsAlertBusinessKey('opened', 'r', 'abc', 3));
  });

  it('accepts only an https runbook link', () => {
    const base = { ...draft, annotations: {} };
    expect(opsAlertRuleDraftSchema.safeParse({ ...base, annotations: { runbookUrl: 'https://docs.example/run' } }).success).toBe(true);
    expect(opsAlertRuleDraftSchema.safeParse({ ...base, annotations: { runbookUrl: 'javascript:alert(1)' } }).success).toBe(false);
  });
});
