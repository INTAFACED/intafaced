import { LEAST_PLOT, node, publishLiveFigures, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();

const unknown = { known: false };
async function publishNoFigure(page) {
  await page.route(/\/api\/v1\/venue\/tickers(\?|$)/, (route) =>
    route.fulfill({ json: { venueId: 'test', asOf: new Date(DEMO_NOW).toISOString(), test: true, value: {} } }),
  );
  await page.route(/\/api\/v1\/venue\/markets(\?|$)/, (route) => {
    const answer = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
    const value = answer.json.value.map((m) => ({ ...m, mark: unknown, funding: unknown, openInterest: unknown }));
    return route.fulfill({ json: { ...answer.json, value } });
  });
}

for (const { width, height, figures, world = '' } of [
  { width: 1440, height: 900, figures: true },
  { width: 1440, height: 900, figures: false, world: ' with no figure published' },
  { width: 390, height: 844, figures: false },
]) {
  test(`desk at ${width}x${height}${world}: after a closed trade the beta's question shows on screen, off the order controls, and takes an answer`, async ({
    page,
  }) => {
    const shot = (name) => `${process.env.PERPS_FIT_SHOTS}/beta-question-${width}${world.replaceAll(' ', '-')}${name}.png`;
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => {
      window.__BETA_VOLT_ROOMS__ = [];
    });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    if (figures) await publishLiveFigures(page);
    if (world) await publishNoFigure(page);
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
    await page.goto('/trade/futures');
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    await expect(page.getByTestId('perps-chart').getByTestId('pc-host').locator('canvas').first()).toBeAttached();
    const card = page.getByTestId('beta-move-question');
    await expect(page.getByTestId('perps-blotter')).toBeAttached();
    await expect(card).toHaveCount(0);

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    const scrolledTo = await page.evaluate(() => window.scrollY);
    const panels = () =>
      page.evaluate(() =>
        [...document.querySelectorAll('.pd-panel')].map((el) => {
          const { x, y, width, height } = el.getBoundingClientRect();
          return { x, y, width, height };
        }),
      );
    const cutFigures = () =>
      page.evaluate(() => {
        const list = document.querySelector('[data-testid="perps-strip"] dl');
        const row = list.getBoundingClientRect();
        const end = Math.min(row.right, document.querySelector('[data-testid="beta-move-question"]').getBoundingClientRect().left);
        return [...list.children]
          .filter((figure) => {
            const at = figure.getBoundingClientRect();
            return at.height > 0 && at.top < row.bottom - 1 && at.bottom > row.top + 1 && at.right > end + 0.5;
          })
          .map((figure) => figure.textContent);
      });
    if (world) await expect(page.getByTestId('perps-strip')).toHaveCount(0);
    const before = await panels();
    closed = true;
    await expect(card).toBeVisible({ timeout: 15_000 });
    if (width >= 1024) expect(await panels(), 'the question moves no panel under the pointer').toEqual(before);
    if (figures) expect(await cutFigures(), 'figures cut by the question').toEqual([]);
    await expect(card.getByRole('heading', { name: 'Would you move your trading here?' })).toBeVisible();
    await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));

    const box = await card.boundingBox();
    const where = JSON.stringify({ box, scrolledTo });
    expect(box.y, where).toBeGreaterThanOrEqual(-0.5);
    expect(box.y + box.height, where).toBeLessThanOrEqual(height + 0.5);
    expect(box.x, where).toBeGreaterThanOrEqual(-0.5);
    expect(box.x + box.width, where).toBeLessThanOrEqual(width + 0.5);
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
    if (width >= 1024) {
      const plot = await page.getByTestId('perps-chart').getByTestId('pc-host').boundingBox();
      expect(plot?.height ?? 0).toBeGreaterThanOrEqual(LEAST_PLOT);
    }
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: shot('') });

    await card.getByRole('button', { name: 'Not yet', exact: true }).click({ timeout: 5_000 });
    if (width >= 1024) expect(await panels(), 'answering moves no panel').toEqual(before);
    if (figures) expect(await cutFigures(), 'figures cut by the answer').toEqual([]);
    if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: shot('-answer') });
    await card.getByRole('textbox').fill(`TEST fit ${width}`);
    await card.getByRole('button', { name: 'Send answer', exact: true }).click({ timeout: 5_000 });
    await expect(card.getByTestId('beta-move-done')).toHaveAttribute('data-answer', 'not-yet');
    expect(sent).toEqual([{ answer: 'not-yet', why: `TEST fit ${width}` }]);

    await card.getByRole('button', { name: 'Not now', exact: true }).click({ timeout: 5_000 });
    await expect(card).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('perps-blotter')).toBeAttached({ timeout: 15_000 });
    await expect(page.getByTestId('perps-chart').getByTestId('pc-host').locator('canvas').first()).toBeAttached();
    await expect(card).toHaveCount(0);
  });
}
