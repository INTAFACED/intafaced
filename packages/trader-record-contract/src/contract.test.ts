import { expect, it } from 'vitest';
import { z } from 'zod';
import { procedureSchemaFiles } from '@intafaced/contracts/procedure';
import { TRADER_RECORD_PROCEDURES } from './procedure-registry.js';

/** What others read of a call: the JSON that is written from its schema. */
interface Exported {
  readonly input: Parameters<typeof z.fromJSONSchema>[0] | null;
}

it("every record's samples get the same verdict from its zod schema and from its JSON export", () => {
  const exported = Object.assign(
    {},
    ...Object.values(procedureSchemaFiles(TRADER_RECORD_PROCEDURES)).map((text) => JSON.parse(text).procedures),
  ) as Record<string, Exported>;
  let compared = 0;
  for (const { name, input, samples } of TRADER_RECORD_PROCEDURES)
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
  // The three calls that take something have eight samples.
  expect(compared).toBeGreaterThanOrEqual(8);
});
