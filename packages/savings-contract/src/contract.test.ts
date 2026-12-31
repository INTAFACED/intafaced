import { procedureSchemaFiles } from '@intafaced/contracts/procedure';
import { expect, it } from 'vitest';
import * as examples from './examples.js';
import { SAVINGS_PROCEDURES } from './procedure-registry.js';
import * as procedures from './procedures.js';
import { fillSchema, moveSchema, overviewSchema, partSchema, savingsStateSchema, toSignSchema, type Overview } from './schemas.js';

it('every call is on the list, is somebody’s, and can be written down for another language', () => {
  expect(SAVINGS_PROCEDURES).toHaveLength(Object.keys(procedures).length);
  expect(new Set(SAVINGS_PROCEDURES.map((p) => p.access.caller))).toEqual(new Set(['signedIn']));
  expect(Object.keys(procedureSchemaFiles(SAVINGS_PROCEDURES)).length).toBeGreaterThan(0);
});

it('every sample gets the verdict that stands beside it', () => {
  for (const p of SAVINGS_PROCEDURES)
    for (const sample of p.samples)
      expect([p.name, p.input.safeParse(sample.input).success]).toEqual([p.name, sample.verdict === 'accept']);
});

const overviews: readonly Overview[] = Object.values(examples.overviews);
it('every example is an answer the service could give, and every state has one', () => {
  overviews.forEach((one) => overviewSchema.parse(one));
  examples.fills.forEach((one) => fillSchema.parse(one));
  partSchema.options.forEach((part) => toSignSchema.parse(examples.toSign(part)));
  expect(new Set(overviews.map((one) => one.state))).toEqual(new Set(savingsStateSchema.options));
  expect(new Set(examples.fills.map((one) => one.state))).toEqual(new Set(fillSchema.shape.state.options));
  const moves = [...overviews.flatMap((one) => one.moves), ...examples.fills.flatMap((one) => one.move ?? [])];
  expect(new Set(moves.map((one) => one.state))).toEqual(new Set(moveSchema.shape.state.options));
});

const units = (amount: string) => {
  const [whole = '0', part = ''] = amount.replace('-', '').split('.');
  return BigInt(whole + part.padEnd(6, '0')) * (amount.startsWith('-') ? -1n : 1n);
};
it('the examples add up, and none says that more can leave than there is without a reason', () => {
  for (const { savings } of overviews) {
    if (savings === null) continue;
    expect(units(savings.worth) + units(savings.takenOut) - units(savings.putIn)).toBe(units(savings.earned ?? '0'));
    expect(units(savings.canLeaveNow) < units(savings.worth)).toBe(savings.why !== null);
  }
});
