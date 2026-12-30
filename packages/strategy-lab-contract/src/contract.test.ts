import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { z } from 'zod';
import { procedureSchemaFiles } from '@intafaced/contracts/procedure';
import { STRATEGY_LAB_PROCEDURES } from './procedure-registry.js';
import { draftReplySchema, testReplySchema } from './schemas.js';

/** What others read of a call: the JSON that is written from its schema. */
interface Exported {
  readonly input: Parameters<typeof z.fromJSONSchema>[0] | null;
}

it("every record's samples get the same verdict from its zod schema and from its JSON export", () => {
  expect(STRATEGY_LAB_PROCEDURES).toHaveLength(12);
  const exported = Object.assign(
    {},
    ...Object.values(procedureSchemaFiles(STRATEGY_LAB_PROCEDURES)).map((text) => JSON.parse(text).procedures),
  ) as Record<string, Exported>;
  let compared = 0;
  for (const { name, input, samples } of STRATEGY_LAB_PROCEDURES)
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
  expect(compared).toBeGreaterThanOrEqual(13);
});

const example = (name: string): unknown => JSON.parse(readFileSync(new URL(`../examples/${name}.json`, import.meta.url), 'utf8'));

it('the three example answers are what a lab gives: an idea understood, a test that lost after costs, and one that held up', () => {
  expect(draftReplySchema.parse(example('draft-understood')).readBack.length).toBeGreaterThan(4);
  const lost = testReplySchema.parse(example('test-lost-after-costs'));
  expect(lost).toMatchObject({ state: 'done', data: { network: 'mainnet' }, trust: { verdict: 'lost_money', luckIn100: null } });
  // It made money until the costs came off.
  expect([Number(lost.money?.gross) > 0, Number(lost.money?.net) < 0]).toEqual([true, true]);
  // No real strategy of ours has held up yet, so this one ran on made-up prices, and its answer says so.
  const held = testReplySchema.parse(example('test-held-up'));
  expect(held).toMatchObject({ state: 'done', data: { network: 'pretend' }, trust: { verdict: 'nothing_against_it' } });
  for (const { money, curve } of [lost, held]) {
    const last = curve.at(-1);
    expect(last?.money).toBe(money?.end);
    expect(Number(last?.held) / Number(money?.start) - 1).toBeCloseTo(Number(money?.coinPercent) / 100, 12);
  }
});
