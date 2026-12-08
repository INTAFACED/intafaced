import { expect, test } from '@playwright/test';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();

/** A control's fill, its layer and its words' colour. */
const look = (control) =>
  control.evaluate((el) => {
    const s = getComputedStyle(el);
    return { fill: s.backgroundColor, layer: s.backgroundImage, text: s.color };
  });

/** The kit's hover layer as the page resolves it: the desk's `--pd-over` (redesign/shell.css), text 1 at 10%, the kit's
 * overlay hover (packages/ui/src/lit/tokens.ts), laid over the control's own rest fill. Read from a probe drawn beside the
 * control, so the test names the layer, never a value. */
const kitLayer = (control) =>
  control.evaluate((el) => {
    const probe = document.createElement('i');
    probe.style.backgroundImage = 'var(--pd-over)';
    el.parentElement.append(probe);
    const value = getComputedStyle(probe).backgroundImage;
    probe.remove();
    return value;
  });

/** Under the pointer the control takes the kit's hover layer over its rest fill; its fill and words stay as at rest. */
async function takesKitHover(page, control) {
  await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation:none!important}' });
  await expect(control).toBeVisible();
  await page.mouse.move(1, 1);
  const rest = await look(control);
  expect(rest.layer, 'no layer at rest').toBe('none');
  await control.hover();
  const over = await look(control);
  const layer = await kitLayer(control);
  expect(layer).toMatch(/^linear-gradient\(/);
  expect(over).toEqual({ fill: rest.fill, layer, text: rest.text });
  await page.mouse.move(1, 1);
  expect((await look(control)).layer, 'the layer leaves with the pointer').toBe('none');
}

const shown = (page, selector) => page.locator(selector).locator('visible=true').first();

// Issue 14437: seven desk controls the redesign gives a hover reaction (its hover-fill attribute; the tint was never
// recorded) take the kit's hover state on their rest fill, Lime A, dark. Words and behaviour stay.
test('desk at 1710x985: the watchlist title takes the kit hover layer (issue 14437)', async ({ page }) => {
  await openDesk(page, 1710, 985);
  await takesKitHover(page, shown(page, '.watchlist-title'));
});

test('desk at 1710x985: the chart Buy and Sell take the kit hover layer (issue 14437)', async ({ page }) => {
  await openDesk(page, 1710, 985);
  await takesKitHover(page, shown(page, '.buy-btn'));
  await takesKitHover(page, shown(page, '.short-btn'));
});

test('desk at 1710x985: the Options layout chart Buy and Sell take the kit hover layer (issue 14437)', async ({ page }) => {
  await openDesk(page, 1710, 985);
  await page.getByTestId('perps-layout-add').first().click();
  await page.getByTestId('perps-preset-options').first().click();
  await expect(page.getByTestId('perps-option-chain').first()).toBeVisible();
  await takesKitHover(page, shown(page, '.buy-btn'));
  await takesKitHover(page, shown(page, '.short-btn'));
});

test('desk at 1710x985: Toggle indicators info takes the kit hover layer (issue 14437)', async ({ page }) => {
  await openDesk(page, 1710, 985);
  await takesKitHover(page, shown(page, '[data-testid=perps-chart-volume-fold]'));
});

test('desk at 1710x985: the book last price takes the kit hover layer (issue 14437)', async ({ page }) => {
  await openDesk(page, 1710, 985);
  await takesKitHover(page, page.getByTestId('perps-chart').getByTestId('perps-book-last'));
});

for (const name of ['Volatility', 'Fundamentals'])
  test(`desk at 1710x985: the scanner ${name} tab takes the kit hover layer; the chosen tab stays still (issue 14437)`, async ({
    page,
  }) => {
    await openDesk(page, 1710, 985);
    await page.getByTestId('perps-layout-add').first().click();
    await page.getByTestId('perps-preset-scanner').click();
    const tabs = page.locator('.scan-tab').locator('visible=true');
    const tab = tabs.filter({ hasText: new RegExp(`^${name}$`) }).first();
    await expect(tab).toHaveAttribute('aria-pressed', 'false');
    await takesKitHover(page, tab);
    // The chosen tab (Summary) takes no layer, as in the redesign (issue 14433).
    const chosen = tabs.and(page.locator('.is-active')).first();
    await expect(chosen).toHaveText('Summary');
    await chosen.hover();
    expect((await look(chosen)).layer).toBe('none');
  });
