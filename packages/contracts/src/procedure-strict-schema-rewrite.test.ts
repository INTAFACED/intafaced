import { Ajv2020 } from 'ajv/dist/2020.js';
import ajvFormats from 'ajv-formats';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { exportJsonSchema, portabilityFindings, REWRITTEN_CHECK } from './procedure-strict-schema.js';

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
