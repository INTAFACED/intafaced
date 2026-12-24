// World: book, restart
import { test, devices } from './journey.mjs';
import { lookRound } from './look-iphone.mjs';

test.use({
  ...devices['iPhone 15'],
  defaultBrowserType: undefined,
  viewport: { width: 393, height: 659 },
  screen: { width: 393, height: 852 },
  browserName: 'chromium',
});
lookRound([393, 659, 393, 852], ['door', 'home', 'long with a stop', 'record']);
