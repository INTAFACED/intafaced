import { describe, expect, it } from 'vitest';
import { procedureSchemaFiles } from '@intafaced/contracts/procedure';
import { sampleDisagreements } from '@intafaced/contracts/procedure-sides';
import { EXCHANGE_PROCEDURES } from './procedure-registry.js';

describe('the written records of exchange calls', () => {
  it("every record's samples get the same verdict from its zod schema and from its JSON export", () => {
    expect(sampleDisagreements(EXCHANGE_PROCEDURES, procedureSchemaFiles(EXCHANGE_PROCEDURES))).toEqual([]);
  });
});
