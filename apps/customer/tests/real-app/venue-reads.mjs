import { expect } from './journey.mjs';
import { api } from './stack.mjs';

/** The person's API session: `who.client` when the step signed in with its second factor, or a fresh sign-in. */
const clientOf = (who) => who.client ?? api(who);

/** The door's status for this person: on, the venue up, and a TEST venue, labelled TEST. */
export async function venueStatus(who) {
  const { status, body } = await (await clientOf(who)).get('/api/v1/venue/status');
  expect(status, JSON.stringify(body).slice(0, 300)).toBe(200);
  expect(body, 'the user-venue door is on and the TEST venue answers').toMatchObject({
    enabled: true,
    available: true,
    test: true,
    label: 'TEST',
  });
  return body;
}
