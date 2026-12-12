export default async ({ page, shot, size, port, connect, conv, at, scenario, state }) => {
  const base = 'http://127.0.0.1:' + port;
  const phone = size.w < 1024;
  const sheet = page.getByTestId('cvt-card');
  const step = async (name, run) => {
    try { await run(); } catch (e) { console.log('STEP FAIL', scenario, size.w, name, String(e).slice(0, 500)); await shot('FAIL-' + name); }
  };
  const form = () => page.waitForSelector('[data-testid="cvt-card"][data-step="form"]', { timeout: 15000 });
  const tab = async (name) => { await sheet.getByRole('tab', { name, exact: true }).click({ timeout: 5000 }); await page.waitForTimeout(600); };
  const pressed = (name) => sheet.getByRole('button', { name, exact: true }).click({ timeout: 5000 });
  const enter = async (value) => { const box = sheet.getByRole('textbox').first(); await box.fill(value).catch(async () => { for (const c of value) await sheet.getByRole('button', { name: c, exact: true }).click(); }); await page.waitForTimeout(1200); };
  const overflow = async (name) => {
    const found = await page.evaluate(() => {
      const d = document.querySelector('dialog[open]');
      const out = { page: document.documentElement.scrollWidth - innerWidth, sheet: d ? d.scrollWidth - d.clientWidth : 0, cut: [] };
      for (const el of (d ?? document).querySelectorAll('*')) if (el.children.length === 0 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible' && el.clientWidth > 1) out.cut.push((el.className + ': ' + el.textContent).slice(0, 80));
      return out;
    });
    console.log('FIT', scenario, size.w, name, JSON.stringify(found));
  };
  const view = async (name) => { await shot(name); await overflow(name); };
  state.conversions.splice(0, state.conversions.length, ...state.conversions.filter((r) => !/^r\d/.test(r.actionKey)));
  await page.goto(base + '/trade/buy'); await sheet.or(page.getByRole('button', { name: /Connect/ })).first().waitFor({ timeout: 15000 }).catch(() => {}); await page.waitForTimeout(2500); await view('01-buy-first');
  await step('connect', async () => { await connect(); await page.waitForTimeout(1500); await page.goto(base + '/trade/buy'); await form(); await page.waitForTimeout(1500); });
  await view('02-buy');
  await step('close', async () => { await pressed('Close dialog'); await page.waitForTimeout(600); await shot('03-page', true); await overflow('03-page'); await page.getByTestId('trade-open-card').or(page.getByTestId('trade-open')).filter({ visible: true }).first().click(); await form(); });
  await step('coin', async () => { await sheet.getByTestId('buy-row').getByRole('button').or(sheet.locator('button[data-testid="buy-row"]')).first().click(); await page.waitForTimeout(400); await view('04-coin'); await sheet.getByRole('searchbox').fill('eth'); await page.waitForTimeout(300); await view('05-coin-search'); await pressed('Back'); });
  await step('pay', async () => { await sheet.getByTestId('pay-row').getByRole('button').or(sheet.locator('button[data-testid="pay-row"]')).first().click(); await page.waitForTimeout(400); await view('06-pay'); await sheet.getByRole('button', { name: /Wallet and trading session/ }).click(); await page.waitForTimeout(600); await view('07-wallet'); await pressed('Back'); });
  await step('buy-typed', async () => { await enter('500'); await view('08-buy-500'); });
  if (scenario !== 'new' && scenario !== 'perps') {
    await step('buy-review', async () => { await pressed('Review buy'); await page.waitForTimeout(700); await view('09-buy-review'); await pressed('Back'); });
    await step('buy-keys', async () => { for (const k of ['100', '250', 'Half', 'Max']) await pressed(k); await page.waitForTimeout(900); await view('10-buy-max'); await pressed('Enter in BTC'); await pressed('0.01'); await page.waitForTimeout(1000); await view('11-buy-in-btc'); await pressed('Enter in USDC'); });
    await step('buy-small', async () => { await enter('2'); await view('12-buy-small'); });
    await step('buy-short', async () => { await enter('9999'); await view('13-buy-short'); });
    await step('buy-large', async () => { await enter('30000'); await view('14-buy-large'); });
  }
  await step('sell', async () => { await tab('Sell'); await page.waitForTimeout(600); await view('15-sell'); if (scenario !== 'new' && scenario !== 'perps') { await pressed('Half'); await page.waitForTimeout(1200); await view('16-sell-half'); await pressed('Review sell'); await page.waitForTimeout(600); await view('17-sell-review'); await pressed('Back'); } });
  await step('convert', async () => { await tab('Convert'); await page.waitForTimeout(700); await view('18-convert'); await enter('500'); await view('19-convert-500'); });
  if (scenario !== 'new' && scenario !== 'perps') {
    await step('convert-review', async () => { await pressed('Preview conversion'); await page.waitForTimeout(700); await view('20-convert-review'); await pressed('Back'); });
    await step('convert-from', async () => { await pressed('Change the From asset'); await page.waitForTimeout(400); await view('21-from'); await pressed('Back'); await pressed('Change the To asset'); await page.waitForTimeout(400); await view('22-to'); await pressed('Back'); });
    await step('convert-swap', async () => { await pressed('Swap From and To'); await page.waitForTimeout(500); await pressed('Half'); await page.waitForTimeout(1200); await view('23-convert-swapped'); await pressed('Swap From and To'); });
    await step('convert-limit', async () => { await pressed('Limit'); await enter('500'); await sheet.getByRole('textbox').nth(1).fill('45000'); await page.waitForTimeout(500); await view('24-convert-limit'); await pressed('Instant'); });
    await step('convert-desk', async () => { await sheet.getByTestId('cvt-limit-words').click(); await page.waitForTimeout(700); await view('25-desk'); await pressed('Back'); await enter('30000'); await view('26-convert-large'); });
    await step('waiting', async () => {
      const owner = await sheet.getAttribute('data-wallet');
      const cloid = '0x' + 'ab'.repeat(16);
      const put = (key, side) => page.evaluate(([o, k, c, s, when]) => localStorage.setItem('venue-convert-unconfirmed:' + o, JSON.stringify({ actionKey: k, venueClientOrderId: c, sent: { at: when, side: s, from: s === 'buy' ? 'USDC' : 'BTC', to: s === 'buy' ? 'BTC' : 'USDC', amount: s === 'buy' ? '500' : '0.01' } })), [owner, key, cloid, side, at(1)]);
      state.byClientId = { venueOrderId: 'x1', venueClientOrderId: cloid, symbol: 'BTC-USDC', side: 'buy', type: 'limit', timeInForce: 'IOC', price: '47157.6', amount: '0.010645', filled: '0.010645', remaining: '0', averagePrice: '46925', status: 'filled', locked: '0', lockedAsset: 'USDC', reduceOnly: false };
      for (const [name, path, rec] of [
        ['buy', '/trade/buy', { k: 'r1', m: 'BTC-USDC', side: 'buy', from: 'USDC', to: 'BTC', paid: '499.516625', got: '0.0106375485', at: at(1), lp: '47157.6' }],
        ['convert', '/trade/convert', { k: 'r2', m: 'BTC-USDC', side: 'buy', from: 'USDC', to: 'BTC', paid: '499.516625', got: '0.0106375485', at: at(1), lp: '47157.6' }],
        ['failed', '/trade/buy', { k: 'r3', m: 'BTC-USDC', side: 'buy', from: 'USDC', to: 'BTC', paid: '0', got: '0', at: at(1), lp: '47157.6', st: 'not_filled' }],
      ]) {
        const row = conv(rec); if (rec.st === 'not_filled') { row.fills = 0; row.filledAt = null; row.venueFee = null; }
        state.conversions.unshift(row);
        await put(rec.k, 'buy');
        await page.goto(base + path); await page.waitForSelector('[data-testid="cvt-unknown"]', { timeout: 15000 }); await page.waitForTimeout(800); if (name === 'buy') await view('30-waiting');
        await pressed('Check order'); await page.waitForTimeout(1500); await view('31-receipt-' + name);
        if (name === 'buy') { await pressed('Done'); await page.waitForTimeout(700); await shot('32-page-after', true); }
      }
    });
  } else {
    await step('deposit', async () => { await page.goto(base + '/trade/buy'); await form(); await page.waitForTimeout(1200); await enter(scenario === 'perps' ? '500' : '50'); await view('33-foot'); if (scenario === 'new') { await pressed('Deposit USDC'); await page.getByRole('dialog', { name: 'Move money' }).waitFor({ timeout: 10000 }); await page.waitForTimeout(2000); await shot('34-deposit'); await page.getByRole('dialog', { name: 'Move money' }).getByRole('button', { name: /close/i }).first().click(); await page.waitForTimeout(800); await view('35-after-deposit'); } });
  }
  await step('header', async () => { await page.goto(base + '/trade/convert'); await form(); await page.waitForTimeout(1500); await view('36-convert-direct'); await page.keyboard.press('Escape'); await page.waitForTimeout(600); await shot('37-page-convert', true); });
};
