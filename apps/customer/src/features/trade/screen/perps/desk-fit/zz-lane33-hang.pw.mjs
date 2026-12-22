import { node, openDesk, publishLiveFigures, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';

useDemoNode();
const watch = async (page) => {
  const cdp = await page.context().newCDPSession(page);
  const scripts = new Map();
  cdp.on('Debugger.scriptParsed', (s) => scripts.set(s.scriptId, s.url));
  await cdp.send('Debugger.enable');
  cdp.on('Debugger.paused', async (e) => {
    const out = [];
    for (const f of e.callFrames.slice(0, 14)) {
      const src = await cdp.send('Debugger.getScriptSource', { scriptId: f.location.scriptId }).catch(() => null);
      const line = src?.scriptSource.split('\n')[f.location.lineNumber] ?? '';
      const c = f.location.columnNumber ?? 0;
      out.push(f.functionName + ' ' + (scripts.get(f.location.scriptId) ?? '').split('/').at(-1) + ':' + f.location.lineNumber + ':' + c + ' | ' + line.slice(Math.max(0, c - 160), c + 160));
    }
    console.log('PAUSED\n' + out.join('\n'));
    await cdp.send('Debugger.resume').catch(() => {});
  });
  const timers = [14, 17, 20, 23].map((s) => setTimeout(() => cdp.send('Debugger.pause').catch((e) => console.log('pause refused ' + e.message)), s * 1000));
  return () => timers.forEach(clearTimeout);
};
const step = async (name, run) => {
  const from = Date.now();
  await Promise.race([run(), new Promise((_, no) => setTimeout(() => no(new Error('stuck at ' + name)), 40_000))]);
  console.log('STEP ' + name + ' ' + (Date.now() - from));
};
test('hang magnifier', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await prepareDemoPage(page, { signedIn: true, node: node.url, refusal: { code: 'perps_fit.no_answer', message: 'none' } });
  const stop = await watch(page);
  await step('goto', () => page.goto('/trade/perps?layout=trade'));
  await step('wallet', () => connectDeskWallet(page));
  await step('loading', () => page.waitForFunction((l) => !document.querySelector(l), LOADING, { timeout: 10_000 }).catch(() => {}));
  const blotter = page.getByTestId('perps-blotter');
  await step('open', () => blotter.locator('.pd-head-search [data-testid="perps-market-search-open"]').click());
  await step('type', () => page.keyboard.type('btc'));
  await step('enter', () => page.keyboard.press('Enter'));
  await step('narrowed', () => blotter.getByRole('button', { name: /^Showing BTC only/ }).textContent());
  await step('open2', () => blotter.locator('.pd-head-search [data-testid="perps-market-search-open"]').click());
  await step('eth', () => page.keyboard.type('eth'));
  await step('enter2', () => page.keyboard.press('Enter'));
  await step('empty', () => blotter.getByRole('button', { name: /^Showing ETH only/ }).click());
  const recent = page.getByTestId('perps-orders');
  await step('menu', () => recent.getByRole('button', { name: 'Panel menu' }).focus());
  for (let i = 0; i < 7; i += 1) await step('shift ' + i, async () => {
    await page.keyboard.press('Shift+Tab');
    console.log(await page.evaluate(() => document.activeElement?.outerHTML.slice(0, 220)));
  });
  stop();
});
test('hang scanner', async ({ page }) => {
  let stop;
  await step('desk', () => openDesk(page, 1440, 900, async () => { stop = await watch(page); await publishLiveFigures(page); }));
  await step('layout', () => page.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true }).click());
  const scan = page.getByTestId('perps-scanner').getByTestId('perps-scan');
  await step('scroll', () => page.getByTestId('perps-scanner').scrollIntoViewIfNeeded());
  await step('add', () => scan.getByRole('button', { name: 'Add filter', exact: true }).click());
  const form = page.getByRole('form', { name: 'Screen filters' });
  await step('kind', () => form.getByRole('combobox', { name: 'Market kind' }).selectOption({ label: 'Spot' }));
  await step('apply', () => form.getByRole('button', { name: 'Apply', exact: true }).press('Enter'));
  await step('rows', () => scan.getByRole('grid', { name: 'Screener results' }).locator('tbody tr[data-symbol]').count());
  await step('columns', () => scan.getByTestId('perps-scan-columns').click({ timeout: 12_000 }));
  const columns = page.getByRole('group', { name: 'Columns', exact: true });
  await step('space', () => columns.getByRole('checkbox', { name: 'Volume 24h' }).press('Space'));
  await step('high', () => columns.getByRole('checkbox', { name: 'High 24h' }).press('Space'));
  await step('frame', () => page.getByRole('combobox', { name: 'Change timeframe' }).selectOption({ label: '1 hour' }));
  await step('escape', () => page.keyboard.press('Escape'));
  await step('chart', () => scan.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Chart' }).click());
  await step('table', () => scan.getByRole('group', { name: 'View' }).getByRole('button', { name: 'Table' }).click());
  stop();
});
test('who covers', async ({ page }) => {
  await openDesk(page, 1440, 900);
  console.log(await page.getByTestId('perps-account').evaluate((box) => {
    const r = box.querySelector('.account-head h2').getBoundingClientRect();
    return document.elementsFromPoint(r.left + 40, r.top + r.height / 2).slice(0, 5).map((e) => e.outerHTML.slice(0, 240)).join('\n---\n');
  }));
  await page.goto('/trade/futures?layout=scanner');
  await page.waitForTimeout(3000);
  const chips = page.locator('.scan-chip');
  console.log(await chips.evaluateAll((all) => all.map((e) => e.outerHTML.slice(0, 200) + ' ' + JSON.stringify(e.getBoundingClientRect())).join('\n')));
  await chips.first().click();
  await page.waitForTimeout(1500);
  console.log(await chips.evaluateAll((all) => all.map((e) => e.outerHTML.slice(0, 200) + ' ' + JSON.stringify(e.getBoundingClientRect())).join('\n')));
});
