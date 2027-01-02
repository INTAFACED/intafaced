import { expect, it } from 'vitest';
import { CONTRACT_PROCEDURES } from './procedure-registry.js';
import { ONE_NAME_TWICE, portabilityFindings } from './procedure-strict-schema.js';

// Catches: the reply that says whether an order of a protected account may go out throwing on every value, on both sides, while every build and type is green.
it('every call can read what it takes and what it gives', () => {
  const broken = CONTRACT_PROCEDURES.flatMap((record) =>
    (['input', 'output'] as const).flatMap((side) =>
      portabilityFindings(record[side], side, `${record.name}.${side}`)
        .filter((one) => one.construct === ONE_NAME_TWICE)
        .map((one) => one.at),
    ),
  );
  expect(CONTRACT_PROCEDURES.length).toBeGreaterThan(300);
  expect(broken).toEqual([]);
});
