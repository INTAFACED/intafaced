// World: book, restart
import { test, devices } from './journey.mjs';
import { lookRound } from './look-iphone.mjs';

test.use({
  ...devices['iPhone 15'],
  viewport: { width: 375, height: 553 },
  screen: { width: 375, height: 667 },
  deviceScaleFactor: 2,
  browserName: 'webkit',
  channel: '',
  launchOptions: {},
});
lookRound([375, 553, 375, 667]);
