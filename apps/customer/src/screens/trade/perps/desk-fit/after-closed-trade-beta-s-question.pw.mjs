import { LEAST_PLOT, node, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { connectDemoWallet, LOADING, prepareDemoPage } from '../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../tests/demo-world/index.mjs';

useDemoNode();

// The beta's closing question on the perp desk (issue 12928), at a laptop's and a phone's size. The seeded trader's
// fills are first answered without the one that closed a trade (its realised P&L set), so the desk does not ask; the page
// is scrolled to its foot, as a phone's is after closing a trade; then the closing fill arrives with the next read. The
// question then shows whole inside the window with nothing scrolled by the test, on none of the order controls, and its
// answer is pressed and kept; Not now puts it away for the visit. The beta's build gives the app its room list
// (beta-volt.ts reads __BETA_VOLT_ROOMS__, a global when no build defines it), so it is given here at run time; the beta
// front's answer path (tooling/beta/beta-front.mjs) is a double holding one answer.
for (const [width, height] of [
  [1440, 900],
  [390, 844],
]) {
  test(`desk at ${width}x${height}: after a closed trade the beta's question shows on screen, off the order controls, and takes an answer`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => {
      window.__BETA_VOLT_ROOMS__ = [];
    });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    let closed = false;
    await page.route(/\/api\/v1\/venue\/fills/, (route) => {
      const answer = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
      const json = structuredClone(answer.json);
      if (!closed) json.value = json.value.filter((fill) => fill.realisedPnl === null);
      return route.fulfill({ status: answer.status ?? 200, json });
    });
    let kept = { answer: null };
    const sent = [];
    await page.route('**/__beta/answer', (route) => {
      const r = route.request();
      if (r.method() === 'POST') {
        sent.push(r.postDataJSON());
        kept = { ...sent.at(-1), at: new Date(DEMO_NOW).toISOString() };
      }
      return route.fulfill({ json: kept });
    });
    await page.goto('/trade/perps');
    await connectDemoWallet(page, { signedIn: true });
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await expect(page.getByTestId('perps-chart').getByTestId('pc-host').locator('canvas').first()).toBeAttached();
    const card = page.getByTestId('beta-move-question');
    // Opening fills alone: no trade closed yet, so nothing is asked.
    await expect(page.getByTestId('perps-blotter')).toBeAttached();
    await expect(card).toHaveCount(0);

    // Where the tester left the page when the trade closed: its foot (a computer's desk never scrolls).
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const scrolledTo = await page.evaluate(() => window.scrollY);
    closed = true;
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card.getByRole('heading', { name: 'Would you move your trading here?' })).toBeVisible();
    await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));

    // The whole card inside the window, with no scroll by the tester.
    const box = await card.boundingBox();
    const where = JSON.stringify({ box, scrolledTo });
    expect(box.y, where).toBeGreaterThanOrEqual(-0.5);
    expect(box.y + box.height, where).toBeLessThanOrEqual(height + 0.5);
    expect(box.x, where).toBeGreaterThanOrEqual(-0.5);
    expect(box.x + box.width, where).toBeLessThanOrEqual(width + 0.5);
    // On no order control: the ticket, the book's Long and Short, the phone's Long and Short bar, each wherever it is drawn.
    const controls = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '[data-testid="perps-ticket"], [data-testid="venue-phone-bar"], [data-testid="perps-book-long"], [data-testid="perps-book-short"]',
        ),
      ].map((el) => {
        const r = el.getBoundingClientRect();
        return { id: el.getAttribute('data-testid'), x: r.x, y: r.y, width: r.width, height: r.height };
      }),
    );
    expect(controls.length).toBeGreaterThan(0);
    for (const c of controls) {
      const across = Math.min(box.x + box.width, c.x + c.width) - Math.max(box.x, c.x);
      const down = Math.min(box.y + box.height, c.y + c.height) - Math.max(box.y, c.y);
      expect(across > 1 && down > 1, `the question on ${c.id}: ${JSON.stringify({ box, c })}`).toBe(false);
    }
    // At a computer the chart still draws a whole plot under it.
    if (width >= 1024) {
      const plot = await page.getByTestId('perps-chart').getByTestId('pc-host').boundingBox();
      expect(plot?.height ?? 0).toBeGreaterThanOrEqual(LEAST_PLOT);
    }
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/beta-question-${width}.png` });

    // Pressed where it shows: a real click on Not yet, the why typed, then Send answer, each one a hit test of its own.
    await card.getByRole('button', { name: 'Not yet', exact: true }).click({ timeout: 5_000 });
    await card.getByRole('textbox').fill(`TEST fit ${width}`);
    await card.getByRole('button', { name: 'Send answer', exact: true }).click({ timeout: 5_000 });
    await expect(card.getByTestId('beta-move-done')).toHaveAttribute('data-answer', 'not-yet');
    expect(sent).toEqual([{ answer: 'not-yet', why: `TEST fit ${width}` }]);

    // Not now puts it away, and it stays away for the visit.
    await card.getByRole('button', { name: 'Not now', exact: true }).click({ timeout: 5_000 });
    await expect(card).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('perps-blotter')).toBeAttached({ timeout: 15_000 });
    await expect(page.getByTestId('perps-chart').getByTestId('pc-host').locator('canvas').first()).toBeAttached();
    await expect(card).toHaveCount(0);
  });
}
