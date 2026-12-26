import { readFileSync } from 'node:fs';
import { NOTE_CODES, PROBLEM_CODES } from '@intafaced/payout-desk-contract';
import { expect, it } from 'vitest';
import { NOTES } from '../store/views.js';

it('why a payout waits: every code has one sentence of its own, and every sentence a code', () => {
  expect(Object.keys(NOTES).sort()).toEqual([...NOTE_CODES].sort());
  for (const note of Object.values(NOTES)) expect(note).toMatch(/^[A-Z].{10,}\.$/);
  expect(new Set(Object.values(NOTES)).size).toBe(NOTE_CODES.length);
  // They can be paid again, in another payout and after a warning. So this one can only ask for it.
  expect(NOTES.paid_not_final).toMatch(/Please don't pay these people again until then.$/);
});

it('the contract package names no problem of a list that the service never gives', () => {
  const source = readFileSync(new URL('./list.ts', import.meta.url), 'utf8');
  expect(PROBLEM_CODES.filter((code) => !source.includes(`'${code}'`))).toEqual([]);
});
