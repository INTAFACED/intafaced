import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

// Issue 13068: when the venue refuses the account read, the reason lies whole in the account panel as it opens, under
// the next-step key, not below the panel's first view.
test('desk at 1440x900 with a wallet, no trading session and the account read refused: the refusal shows whole with nothing scrolled', async ({
  page,
}) => {
  await openDesk(page, 1440, 900, () =>
    page.route(/\/api\/v1\/venue\/account-summary(\?|$)/, (route) =>
      route.fulfill({ status: 502, json: { code: 'trade.venue.read_failed', message: 'The venue did not answer the account read.' } }),
    ),
  );
  const account = page.getByTestId('perps-account');
  await expect(account.getByRole('button', { name: 'Start trading', exact: true })).toBeInViewport({ ratio: 1 });
  const refusal = account.getByTestId('venue-read-problem').filter({ hasText: 'The venue did not answer the account read.' });
  await expect(refusal).toBeVisible();
  await expect(account.getByTestId('venue-risk-targets')).toBeAttached();
  const seen = await account.evaluate((box) => {
    const body = box.querySelector('.pd-panel-body');
    const frame = body.getBoundingClientRect();
    const line = [...box.querySelectorAll('[data-testid="venue-read-problem"]')].find((p) =>
      p.textContent.includes('The venue did not answer the account read.'),
    );
    return {
      scrolled: body.scrollTop,
      frame: { top: frame.top, bottom: frame.bottom },
      parts: [line, box.querySelector('.xd-hold')].map((el) => ({
        id: el.dataset.testid ?? el.className,
        top: el.getBoundingClientRect().top,
        bottom: el.getBoundingClientRect().bottom,
      })),
    };
  });
  expect(seen.scrolled, 'nothing in the panel is scrolled').toBe(0);
  for (const one of seen.parts) {
    expect(one.top, `${one.id} starts inside the panel's first view: ${JSON.stringify(seen)}`).toBeGreaterThanOrEqual(seen.frame.top - 0.5);
    expect(one.bottom, `${one.id} ends inside the panel's first view: ${JSON.stringify(seen)}`).toBeLessThanOrEqual(
      seen.frame.bottom + 0.5,
    );
  }
  await expect(refusal).toBeInViewport({ ratio: 1 });
  await expect(account.getByRole('button', { name: 'Start trading', exact: true })).toBeInViewport({ ratio: 1 });
  if (process.env.PERPS_FIT_SHOTS) await page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/account-refused-1440.png` });
});
