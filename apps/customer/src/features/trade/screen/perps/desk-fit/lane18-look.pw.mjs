import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';

useDemoNode();
const AT = new Date(DEMO_NOW).toISOString();
const CHAIN_ID = demoAnswer('http://x/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW }).json.chainId;

async function prepares(page) {
  const prepared = new Map();
  await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
  });
  await page.route(/\/api\/v1\/venue\/preview(\?|$)/, (route) => {
    const { intent } = route.request().postDataJSON();
    const fee = { known: true, value: { asset: 'USDC', amount: '0.01' } };
    return route.fulfill({
      json: {
        venueId: 'test-venue',
        asOf: AT,
        value: {
          symbol: intent.symbol,
          kind: 'perpetual',
          lock: { asset: 'USDC', amount: '60' },
          role: 'taker',
          venueFee: fee,
          builderFee: fee,
          builderFeeBps: null,
          perpetual: null,
        },
      },
    });
  });
  await page.route(/\/api\/v1\/venue\/prepare(\?|$)/, (route) => {
    const body = route.request().postDataJSON();
    const actionKey = `TEST-action-${prepared.size + 1}`;
    prepared.set(actionKey, body.intent);
    return route.fulfill({
      json: {
        actionKey,
        prepared: {
          venueId: 'test-venue',
          signer: body.signer,
          nonce: String(prepared.size),
          venueClientOrderId: `0x${String(prepared.size).padStart(32, '0')}`,
          typedData: {
            domain: { name: 'TEST venue', version: '1', chainId: CHAIN_ID },
            types: { Order: [{ name: 'action', type: 'string' }] },
            primaryType: 'Order',
            message: { action: actionKey },
          },
          digest: `0x${'ab'.repeat(32)}`,
        },
        reused: false,
        signed: false,
        lastOutcome: null,
      },
    });
  });
}
const dir = process.env.PERPS_FIT_SHOTS;

const words = (page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll(
        '[data-testid^="venue-read"],[role="alert"],.lt-note-bad,.cw-banner,[data-testid="chart-status"],[data-testid="perps-chart-last"],[aria-busy="true"],[data-state="error"]',
      ),
    ]
      .filter((el) => el.checkVisibility())
      .map((el) => {
        const r = el.getBoundingClientRect();
        const panel = el.closest('[data-panel]')?.getAttribute('data-panel') ?? '-';
        return `${panel} | ${el.getAttribute('data-testid') ?? el.className} | ${el.getAttribute('role') ?? ''} | ${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)} | ${el.textContent.trim().slice(0, 140)}`;
      }),
  );

async function look(page, name) {
  if (dir) await page.screenshot({ path: `${dir}/18-${name}.png` });
  console.log(
    `LOOK ${name}\n${(await words(page)).join('\n')}\nDIALOGS ${(await page.locator('dialog,[role=dialog],[role=status],[role=alert]').allTextContents()).join(' ## ').slice(0, 1500)}`,
  );
}

const failing = {
  offline: (route) => route.abort('internetdisconnected'),
  hang: () => undefined,
  limited: (route) =>
    route.fulfill({ status: 429, headers: { 'retry-after': '20' }, json: { code: 'edge.rate_limited', message: 'TEST too many' } }),
  broken: (route) => route.fulfill({ status: 500, body: 'TEST upstream error' }),
  half: (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"venueId":"test","asOf":' }),
  expired: (route) => route.fulfill({ status: 401, json: { code: 'auth.required', message: 'TEST session ended' } }),
  refused: (route) => route.fulfill({ status: 403, json: { code: 'trade.not_allowed', message: 'TEST refused' } }),
};

async function world(page, start = null) {
  const state = { mode: start, only: null };
  await openDesk(page, 1440, 900, async () => {
    await page.route(/\/api\/|\/node|:\d+\/(info|exchange)/, (route) => {
      if (state.mode === null || (state.only && !state.only.test(route.request().url()))) return route.fallback();
      return failing[state.mode](route);
    });
  });
  await page.waitForTimeout(800);
  return state;
}

for (const mode of ['offline'])
  test(`lane18 look ${mode}`, async ({ page }) => {
    const state = await world(page);
    await look(page, `${mode}-0`);
    state.mode = mode;
    await page.waitForTimeout(2500);
    await look(page, `${mode}-1`);
    await page.clock.setFixedTime(new Date(DEMO_NOW + 65_000));
    await page.waitForTimeout(3000);
    await look(page, `${mode}-2`);
    state.mode = null;
    await page.waitForTimeout(3000);
    await look(page, `${mode}-3`);
  });

for (const mode of [])
  test(`lane18 look opens ${mode}`, async ({ page }) => {
    const state = await world(page, mode);
    await look(page, `open-${mode}-1`);
    state.mode = null;
    await page.waitForTimeout(9000);
    await look(page, `open-${mode}-2`);
  });

test('lane18 look confirm lost', async ({ page }) => {
  const state = { gone: false };
  await openDesk(page, 1440, 900, async () => {
    await prepares(page);
    await page.route(/\/api\/v1\/venue\/submit/, (route) => ((state.gone = true), route.abort('internetdisconnected')));
    await page.route(/\/api\/v1\/venue\/(?!submit)/, (route) => (state.gone ? route.abort('internetdisconnected') : route.fallback()));
  });
  const ticket = page.getByTestId('perps-ticket');
  await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.01');
  await ticket.getByRole('button', { name: 'Review long' }).click({ timeout: 5_000 });
  const review = page.getByTestId('venue-review');
  await review.getByRole('button', { name: 'Open long', exact: true }).click();
  const wallet = page.getByRole('dialog', { name: 'Check before you sign' }).getByRole('button', { name: 'Continue in wallet' });
  await wallet.click({ timeout: 8_000 });
  await page.waitForTimeout(3000);
  await look(page, 'confirm-lost-1');
  console.log('OUTCOME', await page.getByTestId('venue-outcome').allTextContents());
  state.gone = false;
  await page.waitForTimeout(4000);
  await look(page, 'confirm-lost-2');
  console.log('OUTCOME', await page.getByTestId('venue-outcome').allTextContents());
});
