// World: book, restart
import { test, devices } from './journey.mjs';
import { nextVenue } from './next-venue.mjs';
import { switchAccounts } from './next-device.mjs';

test.use({ ...devices['iPhone 15'], viewport: { width: 393, height: 852 }, browserName: 'webkit', channel: '', launchOptions: {} });
const run = nextVenue('phone-shared-device', { secondUser: true });

// Catches the phone restoring the previous wallet's total for a frame as the second person reloads Home or Money.
test('after phone sign-out a second person never sees the previous name or balance during a reload', async ({ page, context }) => {
  await switchAccounts(run, page, context, true);
});
