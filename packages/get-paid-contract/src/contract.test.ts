import { expect, it } from 'vitest';
import { procedureSchemaFiles } from '@intafaced/contracts/procedure';
import { GET_PAID_PROCEDURES } from './procedure-registry.js';
import * as procedures from './procedures.js';
import * as shopDoor from './shop-door.js';

const calls = Object.values({ ...procedures, ...shopDoor }).filter((one) => typeof one === 'object' && 'transport' in one);

it('every call is on the list and can be written down for another language', () => {
  expect(GET_PAID_PROCEDURES).toHaveLength(calls.length);
  expect(Object.keys(procedureSchemaFiles(GET_PAID_PROCEDURES)).length).toBeGreaterThan(0);
});

// Catches: a call that anybody can make by accident. The front door lets a stranger through by the path alone.
it('whatever needs no account stands under /v1/open/, and nothing else does', () => {
  for (const p of GET_PAID_PROCEDURES) expect([p.name, p.path.startsWith('/v1/open/')]).toEqual([p.name, p.access.caller === 'public']);
});

it('every sample gets the verdict that stands beside it', () => {
  for (const p of GET_PAID_PROCEDURES)
    for (const sample of p.samples)
      expect([p.name, p.input.safeParse(sample.input).success, JSON.stringify(sample.input)]).toEqual([
        p.name,
        sample.verdict === 'accept',
        JSON.stringify(sample.input),
      ]);
});
