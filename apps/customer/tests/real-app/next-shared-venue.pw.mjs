// World: book, restart
import { test } from './journey.mjs';
import { nextVenue } from './next-venue.mjs';
import { switchAccounts } from './next-device.mjs';
const run = nextVenue('shared-device', { secondUser: true });
// Catches another person's balance flashing before the right one arrives. A final screenshot would miss it.
test('after sign-out the next person on the same browser sees only their own name and money', async ({ page, context }) => {
  await switchAccounts(run, page, context, false);
});
