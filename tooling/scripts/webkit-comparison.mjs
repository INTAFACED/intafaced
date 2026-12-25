// Disposable experiment. No user, credentials, tracing, retries, or form submissions.
import { webkit, devices } from '@playwright/test';
import { stackUrl } from './local-test-facts.mjs';
import { firstDocument } from './journey-first-page.mjs';

const baseURL = stackUrl('customer');
const browser = await webkit.launch();
const count = { normal: 0, intercepted: 0, failed: 0, lost: 0, headerMismatch: 0 };
async function run(offset) {
  for (let i = 0; i < 360; ++i) {
    const mode = (i + offset) % 2 ? 'normal' : 'intercepted';
    const context = await browser.newContext({ ...devices['iPhone 15'], baseURL, viewport: { width: 393, height: 852 } });
    if (mode === 'intercepted') context.on('page', firstDocument);
    const page = await context.newPage();
    let requests = 0;
    let responses = 0;
    page.on('request', (r) => {
      if (r.isNavigationRequest()) requests++;
    });
    page.on('response', (r) => {
      if (r.request().isNavigationRequest()) responses++;
    });
    try {
      const response = await page.goto('/login?redirect=/home', { waitUntil: 'commit', timeout: 7000 });
      const policy = await response?.headerValue('cross-origin-opener-policy');
      if (response?.status() !== 200 || policy !== 'same-origin') count.headerMismatch++;
      count[mode]++;
    } catch (error) {
      console.log('First-document failure', mode, error.name, { requests, responses, stillBlank: page.url() === 'about:blank' });
      count.failed++;
      if (mode === 'intercepted') count.lost++;
    } finally {
      await context.close();
    }
    if (i % 120 === 119) console.log('Progress', offset, i + 1);
  }
}
try {
  await Promise.all([run(0), run(1)]);
  console.log('First-document results', JSON.stringify(count));
  if (count.lost || count.headerMismatch) process.exitCode = 1;
} finally {
  await browser.close();
}
