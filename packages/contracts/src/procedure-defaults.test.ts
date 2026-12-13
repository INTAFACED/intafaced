import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineProcedure, NO_INPUT, procedureJsonSchema } from './procedure.js';

const output = z.object({ ok: z.boolean() });
const base = {
  service: 'svc-tax' as const,
  transport: 'trpc' as const,
  kind: 'query' as const,
  access: { caller: 'public' as const },
};

describe('defineProcedure defaults', () => {
  it('reproduces NO_INPUT, accept sample, and empty refusals identically to explicit fields', () => {
    const explicit = defineProcedure({
      ...base,
      name: 'tax.ping',
      path: 'ping',
      input: NO_INPUT,
      output,
      refusals: {},
      samples: [{ verdict: 'accept' }],
    });
    const defaulted = defineProcedure({
      ...base,
      name: 'tax.ping',
      path: 'ping',
      output,
    });

    expect(defaulted.input).toBe(NO_INPUT);
    expect(defaulted.refusals).toEqual({});
    expect(defaulted.samples).toEqual([{ verdict: 'accept' }]);
    expect(procedureJsonSchema(defaulted)).toEqual(procedureJsonSchema(explicit));
  });

  it('still requires explicit accept and refuse samples when input is not NO_INPUT', () => {
    const spec: Parameters<typeof defineProcedure>[0] = {
      ...base,
      name: 'tax.needSamples',
      path: 'needSamples',
      input: z.object({ id: z.string() }),
      output,
      samples: [{ verdict: 'accept', input: { id: '1' } }],
    };
    expect(() => defineProcedure(spec)).toThrow('samples need at least one accepted input and one refused input');
  });

  it('preserves explicit refusals and custom NO_INPUT samples when supplied', () => {
    const record = defineProcedure({
      ...base,
      name: 'tax.custom',
      path: 'custom',
      output,
      refusals: { 'tax.unavailable': 'SERVICE_UNAVAILABLE' },
      samples: [{ verdict: 'accept' }, { verdict: 'refuse', input: { extra: 1 } }],
    });

    expect(record.input).toBe(NO_INPUT);
    expect(Object.keys(record.refusals)).toEqual(['tax.unavailable']);
    expect(record.samples).toHaveLength(2);
  });
});
