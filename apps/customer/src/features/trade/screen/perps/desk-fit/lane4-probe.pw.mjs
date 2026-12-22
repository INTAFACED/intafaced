import { openDesk, routeDeskSettings, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { test } from '@playwright/test';
useDemoNode();
const dir = process.env.PERPS_FIT_SHOTS;
const more = async (page) => {
  await page.route(/\/api\/v1\/venue\/orders\/open/, (route) => {
    const a = demoAnswer(route.request().url(), 'GET', null, { signedIn: true, now: DEMO_NOW });
    const [one] = a.json.value;
    let id = 920000;
    const add = (side, price, amount, extra = {}) => { id += 1; return { ...one, venueOrderId: String(id), venueClientOrderId: `0x${String(id).padStart(32, '0')}`, side, price, amount, remaining: amount, ...extra }; };
    const exit = (price, role) => add('sell', price, '0.25', { type: role === 'stop_loss' ? 'stop_market' : 'take_profit_market', reduceOnly: true, trigger: { price, source: 'mark', role, state: 'waiting', triggeredAt: null, failure: null } });
    const value = [...a.json.value, add('buy', '58760', '0.05'), add('buy', '58700', '0.05'), add('buy', '58640', '0.1'), add('sell', '58930', '0.04'), add('sell', '59010', '0.05'), exit('57900', 'stop_loss'), exit('59700', 'take_profit')];
    return route.fulfill({ status: 200, json: { ...a.json, value } });
  });
};
for (const [w, h] of [[1440, 900], [2560, 1440], [5120, 1440]]) {
  test(`crowd ${w}`, async ({ page }) => {
    test.setTimeout(240000);
    await openDesk(page, w, h, async () => { await routeDeskSettings(page); await routeDeskSettings(page, 'charts.templates'); await more(page); });
    const chart = page.getByTestId('perps-chart').first();
    await chart.getByTestId('pc-host').locator('canvas').first().waitFor({ timeout: 90000 });
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${dir}/crowd-${w}.png` });
  });
}
