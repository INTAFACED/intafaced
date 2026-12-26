import { expect, it } from 'vitest';
import { procedureSchemaFiles } from '@intafaced/contracts/procedure';
import { PARTNER_DESK_PROCEDURES } from './procedure-registry.js';

it('every sample gets the verdict that its record names, every call that takes something has one of each kind, and all can be written down', () => {
  expect(PARTNER_DESK_PROCEDURES.length).toBeGreaterThan(17);
  for (const { name, input, samples = [] } of PARTNER_DESK_PROCEDURES)
    for (const sample of samples)
      expect(input.safeParse(sample.input).success, `${name}: ${JSON.stringify(sample.input)}`).toBe(sample.verdict === 'accept');
  const without = PARTNER_DESK_PROCEDURES.filter(
    (r) => r.transport === 'http' && r.method === 'POST' && !r.input.safeParse(undefined).success,
  );
  for (const { name, samples = [] } of without) expect(new Set(samples.map((s) => s.verdict)), name).toEqual(new Set(['accept', 'refuse']));
  expect(Object.keys(procedureSchemaFiles(PARTNER_DESK_PROCEDURES)).length).toBeGreaterThan(0);
});
