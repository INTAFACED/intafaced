import { Ajv2020 } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { P2P_TRADES_REPORT_SENSITIVE_REMARK, REMARK_MAX } from './p2p-procedures.js';
import { CONTRACT_PROCEDURES } from './procedure-registry.js';
import { committedProcedureSchemas, sampleDisagreements } from './procedure-sides.js';
import { exportJsonSchema, portabilityFindings, REWRITTEN_CHECK } from './procedure-strict-schema.js';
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

describe('a check after a rewrite is said over the text as sent', () => {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  ajvFormats.default(ajv);
  const cases: [string, z.ZodString, string[]][] = [
    ['trim, min, max', z.string().trim().min(2).max(4), ['ab', ' ab ', ' abcd ', ' abcde ', ' a ', '  ', '', 'a b', ' a\nb ']],
    ['trim, max only', z.string().trim().max(2), ['', '   ', ' ab ', ' abc ', 'a']],
    ['trim, exact length', z.string().trim().length(1), [' a ', 'ab', '  ', ' a﻿']],
    ['length before trim', z.string().length(3).trim(), [' a ', 'abc', 'abcd']],
    ['trim, guid', z.string().trim().guid(), [' 11111111-1111-4111-8111-111111111111\n', '11111111-1111-4111-8111-11111111111', ' x ']],
    ['trim, lower, email, max', z.string().trim().toLowerCase().max(12).email(), [' A@B.CO ', 'a@b.co', ' a@b ', ' abcdefgh@b.co ']],
    [
      'trim, unanchored letter',
      z
        .string()
        .trim()
        .regex(/[A-Za-z]/),
      [' 1a2 ', ' 12 ', '   '],
    ],
    ['trim, start anchored', z.string().trim().regex(/^ab/), [' abc', 'cab', '  ab  ']],
    [
      'lower, case-blind pattern',
      z
        .string()
        .toLowerCase()
        .regex(/^[A-Za-z]+$/),
      ['AB', 'a1'],
    ],
  ];
  for (const [name, schema, inputs] of cases) {
    it(name, () => {
      expect(portabilityFindings(schema, 'input')).toEqual([]);
      const validate = ajv.compile(exportJsonSchema(schema, 'input'));
      for (const input of inputs) expect([input, validate(input)]).toEqual([input, schema.safeParse(input).success]);
    });
  }

  it('names a check no pattern can say, so the record must carry it by name', () => {
    const unsaid: z.ZodString[] = [
      z
        .string()
        .trim()
        .regex(/^[A-Za-z ]{3,5}$/), // can match a space at its ends
      z.string().trim().url(), // a format with no pattern
      z.string().trim().regex(/^a|b$/), // a top-level |
      z
        .string()
        .toLowerCase()
        .regex(/^[a-z]+$/), // reads differently in upper case
      z
        .string()
        .overwrite((v) => v.replace(/-/g, ''))
        .max(3), // a rewrite the export cannot know
    ];
    for (const schema of unsaid) expect(portabilityFindings(schema, 'input')).toEqual([{ at: 'input', construct: REWRITTEN_CHECK }]);
  });
});
