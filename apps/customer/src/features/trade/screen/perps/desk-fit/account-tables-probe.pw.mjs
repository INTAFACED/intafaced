import { openDesk, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { routeBusyAccount } from '../testing/busy-account.test-util.mjs';
import { test } from '@playwright/test';
useDemoNode();
test('probe', async ({ page }) => {
  test.setTimeout(90_000);
  await openDesk(page, 1024, 768, async () => {
    await publishLiveFigures(page);
    await routeBusyAccount(page);
  });
  const blotter = page.getByTestId('venue-blotter');
  await blotter.getByRole('button', { name: 'History', exact: true }).click();
  await blotter.getByRole('button', { name: 'Orders', exact: true }).click();
  const row = blotter.locator('tr[data-client-order-id$="820002"]');
  await row.hover();
  await page.waitForTimeout(500);
  const out = await row.evaluate((tr) => {
    const again = tr.querySelector('[data-cell="again"]');
    const chain = [];
    for (let el = again; el && !el.matches('.sm-cell'); el = el.parentElement) {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      chain.push(`${el.tagName}.${el.className}[${el.dataset.testid ?? ''}] ${Math.round(r.left)}-${Math.round(r.right)} ${Math.round(r.top)}-${Math.round(r.bottom)} pos=${s.position} end=${s.right} ox=${s.overflowX} sl=${el.scrollLeft} sw=${el.scrollWidth} cw=${el.clientWidth} d=${s.display} ct=${s.containerType}/${s.containerName}`);
    }
    return chain;
  });
  console.log('PROBE\n' + out.join('\n'));
  throw new Error('PROBE Error: ' + out.join(' || '));
});
