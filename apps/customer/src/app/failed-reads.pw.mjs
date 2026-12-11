import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { demoAnswer, DEMO_NOW } from '../../tests/demo-world/index.mjs';
import { LOADING } from '../../tests/demo-world/page.mjs';

const { rooms } = JSON.parse(readFileSync(new URL('./beta-screens.json', import.meta.url), 'utf8'));
const OPEN_ROOMS = rooms.filter((path) => !path.includes(':'));
const FAILED = { code: 'failed_reads.unavailable', message: 'The service is unavailable.' };
const STILL_WORDS = /\b(Loading|Looking for)\b[^\n]{0,60}/;
const SAYS = '[role="alert"], [data-venue-reconnecting]';

async function failEveryRead(page) {
  await page.route('**/api/**', (route) => {
    const call = route.request();
    if (call.url().includes('/api/identity/trpc/auth.refresh')) {
      const answer = demoAnswer(call.url(), call.method(), call.postData(), { signedIn: true, now: DEMO_NOW });
      return route.fulfill({ status: answer.status, contentType: 'application/json', body: JSON.stringify(answer.json) });
    }
    return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify(FAILED) });
  });
  await page.routeWebSocket(/\/ws(\/|$)/, (ws) => ws.close({ code: 1011, reason: FAILED.code }));
}

// What still reads as loading after every read failed: "Loading…" words always; a busy mark unless the room also says,
// visibly, that a read failed or that it is reconnecting.
function onlyLoading(page) {
  return page.evaluate(
    ({ loading, still, says }) => {
      const seen = (el) => el.checkVisibility() && (el.textContent ?? '').trim() !== '';
      const said = [...document.querySelectorAll(says)].some(seen);
      const left = new Set();
      if (!said)
        for (const el of document.querySelectorAll(loading))
          if (el.checkVisibility()) left.add(`busy: ${el.getAttribute('aria-label') ?? el.className}`);
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const found = new RegExp(still).exec(node.textContent);
        if (found && node.parentElement?.checkVisibility()) left.add(`words: ${found[0]}`);
      }
      return [...left];
    },
    { loading: LOADING, still: STILL_WORDS.source, says: SAYS },
  );
}

test('the sweep reaches every beta room without an address parameter', () => {
  expect(OPEN_ROOMS.length).toBeGreaterThan(50);
});

for (const path of OPEN_ROOMS) {
  // Catches: a room that, once every read it makes has failed, keeps showing only loading (a busy mark or "Loading…" words)
  // and never says the read failed or that it is reconnecting, so the person waits on a spinner that will not end.
  test(`${path} says so when its reads fail`, async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.clock.setFixedTime(new Date(DEMO_NOW));
    await failEveryRead(page);
    await page.goto(path);
    await expect(page.locator('main').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expect.poll(() => onlyLoading(page), { timeout: 20000, intervals: [500] }).toEqual([]);
  });
}
