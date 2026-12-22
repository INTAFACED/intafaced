import { writeFileSync } from 'node:fs';
import { node, openDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { test } from '@playwright/test';
import { prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();
const shots = process.env.PERPS_FIT_SHOTS ?? '.';

const findings = (page) =>
  page.evaluate(() => {
    const out = { unpublished: [], raw: [], change: [] };
    const seen = (el) => el.getClientRects().length > 0;
    const where = (el) => el.closest('[data-testid]')?.dataset.testid ?? el.className;
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const text = n.textContent.trim();
      if (!text || !n.parentElement || !seen(n.parentElement)) continue;
      if (/publish|not known|unknown/i.test(text)) out.unpublished.push(`${where(n.parentElement)}: ${text}`);
      if (/\d\.\d{6,}|\d{4,}\.\d{3,}/.test(text)) out.raw.push(`${where(n.parentElement)}: ${text}`);
      if (/^[+−-]?\d+\.\d+%$/.test(text)) out.change.push(`${where(n.parentElement)}: ${text}`);
    }
    for (const el of document.querySelectorAll('input')) if (seen(el) && /\.\d{6,}/.test(el.value)) out.raw.push(`input ${where(el)}: ${el.value}`);
    return out;
  });

async function walk(page, name) {
  const found = {};
  const pages = page.getByRole('navigation', { name: 'Layouts' }).getByRole('button');
  const names = (await pages.allTextContents()).filter((one) => ['Summit', 'Chart focus', 'Two charts', 'Scanner', 'P&L', 'Options', 'Trade'].includes(one.trim()));
  for (const layout of names) {
    await pages.getByText(layout, { exact: true }).first().click();
    await page.getByTestId('perps-chart').first().waitFor({ timeout: 20_000 }).catch(() => {});
    await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => {});
    const file = layout.toLowerCase().replace(/[^a-z]+/g, '-');
    await page.screenshot({ path: `${shots}/probe-${name}-${file}.png`, animations: 'disabled' });
    found[layout] = await findings(page);
    const tabs = page.locator('[data-testid="if-futures"] [role="tab"], [data-testid="if-desk"] [role="tab"]');
    const count = Math.min(await tabs.count(), 30);
    for (let i = 0; i < count; i += 1) {
      const tab = tabs.nth(i);
      const label = ((await tab.textContent().catch(() => '')) ?? '').trim();
      if (!(await tab.isVisible().catch(() => false))) continue;
      await tab.click({ timeout: 3_000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 2_500 }).catch(() => {});
      found[`${layout} > ${label}`] = await findings(page);
    }
  }
  writeFileSync(`${shots}/probe-${name}.txt.png`, JSON.stringify(found, null, 1));
}

for (const [width, height] of [[1440, 900], [5120, 1440]]) {
  test(`probe signed out ${width}`, async ({ page }) => {
    test.setTimeout(400_000);
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, { signedIn: false, node: node.url, refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' } });
    await page.goto('/trade/futures');
    await page.getByTestId('perps-ticket').first().waitFor({ timeout: 60_000 });
    await walk(page, `out-${width}`);
  });
  test(`probe signed in ${width}`, async ({ page }) => {
    test.setTimeout(400_000);
    await openDesk(page, width, height, () => publishLiveFigures(page));
    await walk(page, `in-${width}`);
  });
}
test('probe spot', async ({ page }) => {
  test.setTimeout(400_000);
  await openDesk(page, 1440, 900, undefined, '/trade/spot/PURR-USDC');
  await walk(page, 'spot');
});
