import { node, publishLiveFigures, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();
const shots = process.env.PERPS_FIT_SHOTS;
const SIZES = [
  [1440, 900],
  ...(shots
    ? [
        [2560, 1440],
        [5120, 1440],
      ]
    : []),
];

const nothing = () => [];
const noMoney = (rows) => rows.map((row) => ({ ...row, free: '0', locked: '0', total: '0', lockedBy: undefined }));
const noEquity = (sum) => ({ ...sum, equity: '0', free: '0', usedMargin: '0', maintenanceMargin: '0', marginRatio: { known: false } });
const NOTHING_OPEN = { positions: nothing, 'orders/open': nothing, fills: nothing };
const PEOPLE = {
  'signed out': { signedIn: false, step: 'Sign in to trade' },
  'signed in with no wallet': { signedIn: true, wallet: false, step: 'Make a wallet to trade' },
  'a wallet not connected': { signedIn: true, step: 'Connect Demo Wallet' },
  'connected with no money': {
    signedIn: true,
    connect: true,
    reads: { ...NOTHING_OPEN, balances: noMoney, 'account-summary': noEquity },
    step: 'Add funds',
  },
  'money and no trading session': { signedIn: true, connect: true, reads: NOTHING_OPEN, step: 'Review long' },
  'ready with nothing open': {
    signedIn: true,
    connect: true,
    reads: NOTHING_OPEN,
    status: { tradesSignedBy: 'owner_wallet' },
    figures: true,
    step: 'Review long',
  },
  'back after a week with a position': {
    signedIn: true,
    connect: true,
    reads: { positions: (rows) => rows.slice(0, 1), fills: nothing },
    status: { tradesSignedBy: 'owner_wallet' },
    figures: true,
    step: 'Review long',
  },
};

async function answerAs(page, { signedIn, reads = {}, status }) {
  const changed = (read, change) =>
    page.route(new RegExp(`/api/v1/venue/${read}(\\?|$)`), (route) => {
      const r = route.request();
      const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn, now: DEMO_NOW });
      return answer ? route.fulfill({ status: answer.status, json: change(answer.json) }) : route.fallback();
    });
  for (const [read, change] of Object.entries(reads)) await changed(read, (json) => ({ ...json, value: change(json.value) }));
  if (status) await changed('status', (json) => ({ ...json, ...status }));
}

for (const [width, height] of SIZES)
  for (const [name, who] of Object.entries(PEOPLE))
    test(`desk at ${width}x${height}, ${name}: the ticket's one main key is "${who.step}", over a live chart and book`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height });
      await prepareDemoPage(page, {
        signedIn: who.signedIn,
        node: who.wallet === false ? undefined : node.url,
        refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
      });
      await answerAs(page, who);
      if (who.figures) await publishLiveFigures(page);
      await page.goto('/trade/futures');
      const ticket = page.getByTestId('perps-ticket').first();
      const typed = page.getByTestId('venue-ticket-preview').getByRole('textbox', { name: /^Size/ });
      await typed.waitFor({ timeout: 60_000 });
      if (who.connect) {
        await typed.fill('0.002');
        await ticket.getByRole('button', { name: 'Connect Demo Wallet' }).click();
        const sheet = page.getByRole('button', { name: 'Continue in wallet' });
        const real = page.getByTestId('venue-ticket').first();
        await expect(sheet.or(real).first()).toBeVisible({ timeout: 30_000 });
        if (await sheet.isVisible()) await sheet.click();
        const kept = real
          .getByTestId('perps-ticket-size')
          .or(real.getByRole('textbox', { name: /^Size/ }))
          .first();
        await expect(kept, 'the size typed before the wallet connected').toHaveValue('0.002', { timeout: 30_000 });
        if (who.step === 'Add funds') await kept.fill('');
      }

      const main = ticket.locator('.xd-ticket-go').getByText(who.step, { exact: true });
      await expect(main).toBeInViewport({ ratio: 1, timeout: 20_000 });
      const mains = await ticket.evaluate((el) =>
        [...el.querySelectorAll('.lit-button[data-tone="primary"]')].map((key) => key.textContent.trim()),
      );
      expect(mains, 'main keys in the ticket').toEqual([who.step]);
      await expect(page.getByTestId('perps-chart').locator('canvas').first()).toBeVisible({ timeout: 60_000 });
      await expect(page.getByTestId('perps-strip')).toHaveCount(who.figures ? 1 : 0);
      if (!shots) return;
      const file = `${shots}/first-${width}-${name.replaceAll(' ', '-')}`;
      await page.screenshot({ path: `${file}.png`, animations: 'disabled', timeout: 90_000 });
      await ticket.screenshot({ path: `${file}-ticket.png`, animations: 'disabled', timeout: 90_000 });
    });
