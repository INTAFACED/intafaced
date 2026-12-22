import { describe, expect, it } from 'vitest';
import { procedureSchemaFiles } from '@intafaced/contracts/procedure';
import { sampleDisagreements } from '@intafaced/contracts/procedure-sides';
import { LEDGER_PROCEDURES } from './procedure-registry.js';

describe("the written records of the ledger's doors", () => {
  it("every record's samples get the same verdict from its zod schema and from its JSON export", () => {
    expect(sampleDisagreements(LEDGER_PROCEDURES, procedureSchemaFiles(LEDGER_PROCEDURES))).toEqual([]);
  });
});
