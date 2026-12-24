// World: book, restart
import { test, devices } from './journey.mjs';
import { lookRound } from './look-iphone.mjs';

test.use({
  ...devices['iPhone 15'],
  viewport: { width: 393, height: 659 },
  screen: { width: 393, height: 852 },
  deviceScaleFactor: 2,
  browserName: 'webkit',
  channel: '',
  launchOptions: {},
});
lookRound([393, 659, 393, 852]);
