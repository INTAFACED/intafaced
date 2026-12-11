import { expect, it } from 'vitest';
import { P2P_TRADES_REPORT_SENSITIVE_REMARK, REMARK_MAX } from './p2p-procedures.js';
import { CONTRACT_PROCEDURES } from './procedure-registry.js';
import { committedProcedureSchemas, sampleDisagreements } from './procedure-sides.js';
import type { ProcedureRecord } from './procedure.js';

// zod checks a `.trim()`med string after trimming it; the export must say the same, not check the text as sent.

const exported = committedProcedureSchemas(new URL('../procedures/', import.meta.url));

it('exports the same verdict for a payment remark with surrounding spaces', () => {
  const record = {
    ...P2P_TRADES_REPORT_SENSITIVE_REMARK,
    samples: [
      {
        verdict: 'accept' as const,
        input: {
          caseId: '11111111-1111-4111-8111-111111111111',
          tradeId: '22222222-2222-4222-8222-222222222222',
          remark: ` ${'x'.repeat(REMARK_MAX)} `,
        },
      },
      {
        verdict: 'refuse' as const,
        input: {
          caseId: '11111111-1111-4111-8111-111111111111',
          tradeId: '22222222-2222-4222-8222-222222222222',
          remark: ` ${'x'.repeat(REMARK_MAX + 1)} `,
        },
      },
      {
        verdict: 'refuse' as const,
        input: { caseId: '11111111-1111-4111-8111-111111111111', tradeId: '22222222-2222-4222-8222-222222222222', remark: ' \n ' },
      },
    ],
  };
  expect(sampleDisagreements([record], exported)).toEqual([]);
});

/** `value` with every string inside it padded by a space and a line end on each side. */
function padded(value: unknown): unknown {
  if (typeof value === 'string') return ` \n${value}\t `;
  if (Array.isArray(value)) return value.map(padded);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, padded(v)]));
  return value;
}

it('every accepted sample, padded with whitespace, that the record still accepts the export accepts too', () => {
  const records: ProcedureRecord[] = CONTRACT_PROCEDURES.flatMap((record) => {
    const samples = record.samples
      .filter((s) => s.verdict === 'accept' && 'input' in s && s.input !== undefined)
      .map((s) => ({ verdict: 'accept' as const, input: padded(s.input) }))
      .filter((s) => record.input.safeParse(s.input).success);
    return samples.length === 0 ? [] : [{ ...record, samples }];
  });
  // Trimmed strings are everywhere: the sweep must have reached many records for it to hold anything.
  expect(records.length).toBeGreaterThan(50);
  expect(sampleDisagreements(records, exported)).toEqual([]);
});
