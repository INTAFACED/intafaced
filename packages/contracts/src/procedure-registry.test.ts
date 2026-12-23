import { describe, expect, it } from 'vitest';
import { CONTRACT_PROCEDURES } from './procedure-registry.js';
import { rustRecordDrift } from './procedure-sides.js';

describe('the written records of calls', () => {
  // Catches: a Rust service keeps answering an old contract because a record changed and the file its tests read did not.
  it('the files the Rust tests read are what the records say', () => {
    expect(rustRecordDrift(new URL('../procedures/', import.meta.url), CONTRACT_PROCEDURES)).toEqual([]);
  });
});

// Catches: a good change turned red because it groups its records in a form the script can't read, or a call that left its server while its record stays.
