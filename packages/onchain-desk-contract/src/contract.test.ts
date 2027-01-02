import { expect, it } from 'vitest';
import { z } from 'zod';
import { procedureSchemaFiles } from '@intafaced/contracts/procedure';
import { EXAMPLES } from './examples.js';
import { provenPlan } from './signed/index.js';
import { ONCHAIN_DESK_PROCEDURES } from './procedure-registry.js';
import {
  actingSchema,
  deskSchema,
  linkedSchema,
  orderSchema,
  outcomeSchema,
  planSchema,
  quoteSchema,
  termsSchema,
  tradesSchema,
  walletSchema,
} from './schemas.js';

/** What others read of a call: the JSON that is written from its schema. */
interface Exported {
  readonly input: Parameters<typeof z.fromJSONSchema>[0] | null;
}

// Catches: an amount as a number, or an unlimited approval, that one side of a call takes and the other refuses; the types don't see samples.
it("every record's samples get the same verdict from its zod schema and from its JSON export", () => {
  expect(ONCHAIN_DESK_PROCEDURES).toHaveLength(23);
  const exported = Object.assign(
    {},
    ...Object.values(procedureSchemaFiles(ONCHAIN_DESK_PROCEDURES)).map((text) => JSON.parse(text).procedures),
  ) as Record<string, Exported>;
  let compared = 0;
  for (const { name, input, samples } of ONCHAIN_DESK_PROCEDURES)
    for (const sample of samples) {
      const isAccepted = sample.verdict === 'accept';
      const says = `${name}: ${JSON.stringify(sample.input)}`;
      expect(input.safeParse(sample.input).success, says).toBe(isAccepted);
      const json = exported[name]?.input;
      if (json === null) continue;
      expect(json, `${name} is not in the JSON export`).toBeDefined();
      expect(z.fromJSONSchema(json!).safeParse(sample.input).success, `${says}, by the JSON export`).toBe(isAccepted);
      compared++;
    }
  expect(compared).toBeGreaterThanOrEqual(20);
});

// Catches: a screen built against an answer that the service can't give; the types say `string` where the schema wants an exact decimal.
it('every example is an answer that the service could give', () => {
  const all: [z.ZodType, readonly unknown[]][] = [
    [deskSchema, [EXAMPLES.desk]],
    [quoteSchema, [EXAMPLES.quote]],
    [linkedSchema, Object.values(EXAMPLES.linked)],
    [termsSchema, Object.values(EXAMPLES.before)],
    [walletSchema, Object.values(EXAMPLES.wallet)],
    [orderSchema, Object.values(EXAMPLES.orders)],
    [planSchema, Object.values(EXAMPLES.plans)],
    [actingSchema, Object.values(EXAMPLES.acting)],
    [outcomeSchema, Object.values(EXAMPLES.outcomes)],
    [tradesSchema, Object.values(EXAMPLES.trades)],
  ];
  for (const [schema, answers] of all) for (const answer of answers) expect(schema.parse(answer)).toEqual(answer);
  // Each repeated order and stop is what its number is the hash of, as with a real one.
  for (const plan of Object.values(EXAMPLES.plans)) expect(provenPlan(plan, plan), plan.id).not.toBeNull();
});
