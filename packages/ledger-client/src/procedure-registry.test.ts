import { describe, expect, it } from 'vitest';
import { committedProcedureSchemas, sampleDisagreements } from '@intafaced/contracts/procedure-sides';
import { LEDGER_PROCEDURES } from './procedure-registry.js';

const committed = () => committedProcedureSchemas(new URL('../procedures/', import.meta.url));

describe("the written records of the ledger's doors", () => {
  it("every record's samples get the same verdict from its zod schema and from its committed JSON export", () => {
    expect(sampleDisagreements(LEDGER_PROCEDURES, committed())).toEqual([]);
  });
});
