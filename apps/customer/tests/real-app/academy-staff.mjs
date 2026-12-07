import { expect } from './journey.mjs';
import { founderDoor } from './founder-door.mjs';
import { EDGE, ORIGIN } from './stack.mjs';

/**
 * Staff calls on Academy's admin door as the stack's TEST founder A, the same door the console uses: `staff(kind,
 * procedure, input)` asks a query when `kind` is 'query' and a mutation otherwise, fails the step on any answer but 200,
 * and returns the answer's data. Each call takes a fresh token (founder-door.mjs).
 */
export function academyStaff(door = founderDoor()) {
  return async function staff(kind, procedure, input) {
    const { ctx, token } = await door();
    const res =
      kind === 'query'
        ? await ctx.edge.query('academy', procedure, input, token)
        : await ctx.edge.mutate('academy', procedure, input, token);
    expect(res.status, res.text.slice(0, 300)).toBe(200);
    return JSON.parse(res.text).result.data;
  };
}

/**
 * What one of Academy's signed-out doors answers, read straight from Edge as the page reads it: fails the step on any
 * answer but 200 and returns the answer's data.
 */
export async function academyPublic(procedure, input) {
  const query = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await fetch(`${EDGE}/api/academy/trpc/${procedure}${query}`, { headers: { origin: ORIGIN } });
  const text = await res.text();
  expect(res.status, text.slice(0, 300)).toBe(200);
  return JSON.parse(text).result.data;
}
