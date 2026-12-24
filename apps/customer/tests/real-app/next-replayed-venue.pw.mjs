// World: book, restart
// Play money only. Fill records, positions and funding from the signed practice runs. Move the clock to today and give the orders local IDs.
import { test, expect } from './journey.mjs';
import { nextVenue, wallet } from './next-venue.mjs';
import { venueRecord } from './venue.mjs';
import { openToTrade, expectFront } from './next-front.mjs';
const fixtures = {
  0: {
    name: 0,
    symbol: 'BTC-PERP',
    parts: [
      [0, -1, 'buy', '0.01', '50001', 'taker', '0.225004', '0', 'USDC', null, '0'],
      [1, 0, 'sell', '0.01', '49995', 'taker', '0.224977', '0', 'USDC', '-0.06', '0.01'],
      [1, 0, 'sell', '0.01', '49994', 'taker', '0.224973', '0', 'USDC', null, '0'],
    ],
    funding: [],
    held: {
      size: '0.01',
      entryPrice: '49994',
      markPrice: '50000',
      unrealisedPnl: '-0.06',
      marginMode: 'cross',
      margin: '25',
      leverageBps: 200000,
      liquidationPrice: { known: true, value: '9925847.4' },
      maintenanceMargin: { known: true, value: '6.25' },
      side: 'short',
    },
    orders: [],
    ended: ['-0.509981'],
    net: '-0.224973',
    closed: '0',
    fees: '0.224973',
    paid: '0',
    open: '-0.06',
    marked: '-0.284973000000000000',
  },
  287: {
    name: 287,
    symbol: 'HYPE-PERP',
    parts: [
      [0, -13800514, 'sell', '14.5', '60.17', 'taker', '0.39261', '0', 'USDC', null, '0'],
      [1, -13800512, 'buy', '11', '60.11', 'taker', '0.297545', '0', 'USDC', '0.66', '-14.5'],
      [2, -13800510, 'buy', '9', '59.9', 'taker', '0.242595', '0', 'USDC', '0.945', '-3.5'],
      [3, -10800015, 'sell', '13', '60.2', 'taker', '0.35217', '0', 'USDC', '1.65', '5.5'],
      [4, -10800006, 'buy', '7.5', '60.18', 'taker', '0.203108', '0', 'USDC', '0.15', '-7.5'],
      [5, -10800004, 'buy', '2.5', '60.04', 'taker', '0.067545', '0', 'USDC', null, '0'],
      [6, -10799978, 'sell', '8', '59.81', 'taker', '0.215316', '0', 'USDC', '-0.575', '2.5'],
      [7, -10799972, 'buy', '5.5', '59.91', 'taker', '0.148278', '0', 'USDC', '-0.55', '-5.5'],
      [8, -10799970, 'buy', '15', '60.08', 'taker', '0.40554', '0', 'USDC', null, '0'],
      [9, -10799964, 'sell', '1.5', '60.17', 'taker', '0.040615', '0', 'USDC', '0.135', '15'],
      [10, -10799960, 'sell', '17.5', '60.31', 'taker', '0.474942', '0', 'USDC', '3.105', '13.5'],
      [11, -10799944, 'buy', '4', '60.7', 'taker', '0.10926', '0', 'USDC', '-1.56', '-4'],
      [12, -10799940, 'buy', '9', '60.57', 'taker', '0.245309', '0', 'USDC', null, '0'],
      [13, -10799935, 'sell', '4.5', '60.39', 'taker', '0.12229', '0', 'USDC', '-0.81', '9'],
      [14, -7200009, 'sell', '2.25', '60.34', 'taker', '0.061095', '0', 'USDC', '-0.5175', '4.5'],
      [15, -7200001, 'sell', '1.12', '60.02', 'taker', '0.030251', '0', 'USDC', '-0.616', '2.25'],
      [16, -7199989, 'sell', '0.56', '59.91', 'taker', '0.015098', '0', 'USDC', '-0.3696', '1.13'],
      [17, -7199981, 'sell', '0.57', '60.02', 'taker', '0.015396', '0', 'USDC', '-0.3135', '0.57'],
      [18, -7199973, 'sell', '12', '60.11', 'taker', '0.324594', '0', 'USDC', null, '0'],
      [19, -7199972, 'sell', '7.5', '62', 'maker', '0.06975', '0', 'USDC', null, '-12'],
      [20, -7199972, 'buy', '12', '64.13', 'taker', '0.346302', '0', 'USDC', '-39.516923076923076924', '-19.5'],
      [21, -7199971, 'sell', '1.5', '64.11', 'taker', '0.043275', '0', 'USDC', null, '-7.5'],
      [22, -7199961, 'sell', '5', '64.01', 'taker', '0.144023', '0', 'USDC', null, '-9'],
      [23, -7199955, 'buy', '14', '64.08', 'taker', '0.403704', '0', 'USDC', '-24.628076923076923076', '-14'],
      [24, -7199953, 'buy', '4', '64.3', 'taker', '0.11574', '0', 'USDC', null, '0'],
      [25, -7199947, 'sell', '4', '64.47', 'taker', '0.116046', '0', 'USDC', '0.68', '4'],
      [26, -7199942, 'sell', '6.5', '64.36', 'taker', '0.188253', '0', 'USDC', null, '0'],
      [27, -7199938, 'buy', '14', '64.26', 'taker', '0.404838', '0', 'USDC', '0.65', '-6.5'],
      [28, -3600007, 'sell', '12', '64.15', 'taker', '0.34641', '0', 'USDC', '-0.825', '7.5'],
      [29, -3600003, 'buy', '2.25', '64.09', 'taker', '0.064892', '0', 'USDC', '0.135', '-4.5'],
      [30, -3599999, 'sell', '6.5', '64.18', 'taker', '0.187727', '0', 'USDC', null, '-2.25'],
      [31, -3599997, 'sell', '0.5', '63.99', 'taker', '0.014398', '0', 'USDC', null, '-8.75'],
      [32, -3599995, 'sell', '5.5', '64', 'taker', '0.1584', '0', 'USDC', null, '-9.25'],
      [33, -3599993, 'buy', '7.37', '64.25', 'taker', '0.213086', '0', 'USDC', '-1.091759322033898306', '-14.75'],
      [34, -3599989, 'buy', '7.38', '64.08', 'taker', '0.21281', '0', 'USDC', '0.161359322033898306', '-7.38'],
      [35, -3599985, 'buy', '11.5', '63.91', 'taker', '0.330735', '0', 'USDC', null, '0'],
      [36, -3599977, 'buy', '3.5', '63.97', 'taker', '0.100753', '0', 'USDC', null, '11.5'],
      [37, -3599969, 'sell', '7.5', '63.86', 'taker', '0.215528', '0', 'USDC', '-0.48', '15'],
      [38, -3599963, 'buy', '3.5', '63.85', 'taker', '0.100564', '0', 'USDC', null, '7.5'],
      [39, -3599959, 'buy', '6', '63.81', 'taker', '0.172287', '0', 'USDC', null, '11'],
      [40, -3599954, 'sell', '23.5', '63.82', 'taker', '0.674897', '0', 'USDC', '-0.825', '17'],
      [41, -3599942, 'buy', '20', '63.72', 'taker', '0.57348', '0', 'USDC', '0.65', '-6.5'],
      [42, -13, 'buy', '11', '63.51', 'taker', '0.314375', '0', 'USDC', null, '13.5'],
      [43, -5, 'buy', '4.5', '63.34', 'taker', '0.128264', '0', 'USDC', null, '24.5'],
      [44, -3, 'buy', '10.5', '63.26', 'taker', '0.298904', '0', 'USDC', null, '29'],
      [45, 0, 'buy', '11', '62', 'maker', '0.1023', '0', 'USDC', null, '39.5'],
      [46, 0, 'sell', '11', '59.02', 'taker', '0.292149', '0', 'USDC', '-45.651089108910891089', '50.5'],
      [47, 0, 'sell', '4.5', '59.02', 'taker', '0.119516', '0', 'USDC', '-18.675445544554455445', '39.5'],
    ],
    funding: [
      [-10800521, 'long', '5.5', '60.27', '-0.00023', '0.076241'],
      [-7200521, 'long', '4.5', '60.4', '-0.00023', '0.062514'],
      [-3600521, 'long', '7.5', '64.39', '-0.00023', '0.111072'],
      [-521, 'long', '13.5', '63.71', '0.00012', '-0.10321'],
    ],
    held: {
      size: '35',
      entryPrice: '63.170099',
      markPrice: '59.03',
      unrealisedPnl: '-144.903465346534653466',
      marginMode: 'cross',
      margin: '206.605',
      leverageBps: 100000,
      liquidationPrice: { known: false, none: true },
      maintenanceMargin: { known: true, value: '103.3025' },
      side: 'long',
    },
    orders: [],
    ended: ['-2.71309036170212766', '0.27694536170212766'],
    net: '-66.072351653465346534',
    closed: '-64.326534653465346534',
    fees: '1.642607',
    paid: '-0.10321',
    open: '-144.903465346534653466',
    marked: '-210.975817000000000000',
  },
  520: {
    name: 520,
    symbol: 'BTC-PERP',
    parts: [
      [0, -3000565, 'sell', '0.0042', '49976', 'taker', '0.094455', '0', 'USDC', null, '0'],
      [1, -3000563, 'sell', '0.0057', '49993', 'taker', '0.128233', '0', 'USDC', null, '-0.0042'],
      [2, -3000561, 'sell', '0.0045', '49993', 'taker', '0.101236', '0', 'USDC', null, '-0.0099'],
      [3, -3000557, 'buy', '0.0072', '49995', 'taker', '0.161984', '0', 'USDC', '-0.0501', '-0.0144'],
      [4, -3000555, 'buy', '0.0036', '49995', 'taker', '0.080992', '0', 'USDC', '-0.02505', '-0.0072'],
      [5, -3000553, 'buy', '0.0036', '50012', 'taker', '0.08102', '0', 'USDC', '-0.08625', '-0.0036'],
      [6, -66, 'sell', '0.0093', '49989', 'taker', '0.209204', '0', 'USDC', null, '0'],
      [7, -62, 'buy', '0.00465', '50014', 'taker', '0.104655', '0', 'USDC', '-0.11625', '-0.0093'],
      [8, -55, 'sell', '0.0078', '50029', 'taker', '0.175602', '0', 'USDC', null, '-0.00465'],
      [9, -53, 'buy', '0.00622', '50031', 'taker', '0.140037', '0', 'USDC', '-0.105365301204819278', '-0.01245'],
      [10, -51, 'buy', '0.01583', '50026', 'taker', '0.356361', '0', 'USDC', '-0.074384698795180722', '-0.00623'],
      [11, -47, 'sell', '0.0141', '50024', 'taker', '0.317403', '0', 'USDC', '-0.0192', '0.0096'],
      [12, -43, 'buy', '0.00225', '50029', 'taker', '0.050655', '0', 'USDC', '-0.01125', '-0.0045'],
      [13, -39, 'sell', '0.0039', '50011', 'taker', '0.08777', '0', 'USDC', null, '-0.00225'],
      [14, -35, 'buy', '0.00765', '49990', 'taker', '0.172091', '0', 'USDC', '0.1584', '-0.00615'],
      [15, -33, 'sell', '0.00075', '49988', 'taker', '0.016871', '0', 'USDC', '-0.0015', '0.0015'],
      [16, -31, 'buy', '0.0042', '50001', 'taker', '0.094502', '0', 'USDC', null, '0.00075'],
      [17, -29, 'sell', '0.00765', '49979', 'taker', '0.172053', '0', 'USDC', '-0.10065', '0.00495'],
      [18, -25, 'sell', '0.0018', '49984', 'taker', '0.040488', '0', 'USDC', null, '-0.0027'],
      [19, -23, 'buy', '0.012', '49986', 'taker', '0.269925', '0', 'USDC', '-0.0225', '-0.0045'],
      [20, -21, 'sell', '0.00375', '49964', 'taker', '0.084315', '0', 'USDC', '-0.0825', '0.0075'],
      [21, -19, 'buy', '0.0006', '49966', 'taker', '0.013491', '0', 'USDC', null, '0.00375'],
      [22, -13, 'buy', '0.0054', '49989', 'taker', '0.121474', '0', 'USDC', null, '0.00435'],
      [23, -9, 'buy', '0.0081', '49997', 'taker', '0.18224', '0', 'USDC', null, '0.00975'],
      [24, -7, 'sell', '0.0042', '49995', 'taker', '0.094491', '0', 'USDC', '0.015847058823529412', '0.01785'],
      [25, -5, 'sell', '0.0057', '49995', 'taker', '0.128238', '0', 'USDC', '0.021506722689075631', '0.01365'],
      [26, -3, 'sell', '0.0066', '50009', 'taker', '0.148527', '0', 'USDC', '0.117302521008403361', '0.00795'],
      [27, 0, 'sell', '0.0048', '52013', 'maker', '0.03745', '0', 'USDC', '2.729393697478991596', '0.00135'],
      [28, 0, 'buy', '0.00345', '53345', 'taker', '0.082819', '0', 'USDC', '-4.5954', '-0.00345'],
    ],
    funding: [],
    orders: [
      {
        type: 'limit',
        side: 'buy',
        price: '48013',
        amount: '0.01245',
        filled: '0',
        remaining: '0.01245',
        trigger: null,
        reduceOnly: false,
        status: 'open',
        timeInForce: 'GTC',
        averagePrice: null,
        ref: 100,
      },
      {
        type: 'limit',
        side: 'buy',
        price: '47997',
        amount: '0.0087',
        filled: '0',
        remaining: '0.0087',
        trigger: null,
        reduceOnly: false,
        status: 'open',
        timeInForce: 'GTC',
        averagePrice: null,
        ref: 101,
      },
    ],
    ended: ['1.8495380625', '-4.7051361875'],
  },
  armed: {
    name: 'armed',
    symbol: 'BTC-PERP',
    parts: [[0, 0, 'buy', '0.0188', '100000', 'taker', '0.846', '0', 'USDC', null, '0']],
    funding: [],
    held: {
      size: '0.0188',
      entryPrice: '100000',
      markPrice: '100000',
      unrealisedPnl: '0',
      marginMode: 'cross',
      margin: '94',
      leverageBps: 200000,
      liquidationPrice: { known: false, none: true },
      maintenanceMargin: { known: true, value: '23.5' },
      side: 'long',
    },
    orders: [
      {
        type: 'market',
        side: 'sell',
        price: '88200',
        amount: '0.0188',
        filled: '0',
        remaining: '0.0188',
        trigger: { price: '98000', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
        reduceOnly: true,
        status: 'open',
        timeInForce: 'IOC',
        averagePrice: null,
        ref: 100,
      },
    ],
    ended: [],
    net: '-0.846',
    closed: '0',
    fees: '0.846',
    paid: '0',
    open: '0',
    marked: '-0.846000000000000000',
  },
  gap: {
    name: 'gap',
    symbol: 'BTC-PERP',
    parts: [
      [0, -4001, 'buy', '0.0188', '100000', 'taker', '0.846', '0', 'USDC', null, '0'],
      [1, 0, 'sell', '0.0094', '95988', 'taker', '0.406029', '0', 'USDC', '-37.7128', '0.0188'],
    ],
    funding: [],
    held: {
      size: '0.0094',
      entryPrice: '100000',
      markPrice: '95988',
      unrealisedPnl: '-37.7128',
      marginMode: 'cross',
      margin: '45.11436',
      leverageBps: 200000,
      liquidationPrice: { known: false, none: true },
      maintenanceMargin: { known: true, value: '11.27859' },
      side: 'long',
    },
    orders: [
      {
        type: 'market',
        side: 'sell',
        price: '88200',
        amount: '0.0188',
        filled: '0.0094',
        remaining: '0.0094',
        trigger: { price: '98000', source: 'mark', role: 'stop_loss', state: 'triggered', triggeredAt: 0, failure: null },
        reduceOnly: true,
        status: 'partially_filled',
        timeInForce: 'IOC',
        averagePrice: '95988',
        ref: 1,
      },
    ],
    ended: [],
    net: '-38.964829',
    closed: '-37.7128',
    fees: '1.252029',
    paid: '0',
    open: '-37.7128',
    marked: '-76.677629000000000000',
  },
};
const run = nextVenue('fill-history');
const btc = 'BTC-PERP';
const title = (t) => t.replace(/\s+/g, ' ').trim();
function snapshot(which, zero, entry) {
  const { symbol, parts, held, funding, orders } = fixtures[which];
  const at = (t) => new Date(zero + t).toISOString();
  const fills = parts.map(([order, t, side, amount, price, role, venueFee, builderFee, feeAsset, realisedPnl, positionBefore], i) => ({
    symbol,
    fillId: 'sample-' + which + '-' + i,
    venueClientOrderId: which === 0 && order === 1 ? entry : 'test-' + which + '-' + order,
    side,
    amount,
    price,
    role,
    venueFee,
    builderFee,
    feeAsset,
    realisedPnl,
    positionBefore,
    filledAt: at(t),
    origin: which === 'gap' && i === 1 ? 'stop' : 'user',
  }));
  const payments = funding.map(([t, side, size, markPrice, rate, amount], i) => ({
    symbol,
    paymentId: 'sample-' + which + '-' + i,
    periodAt: at(t),
    side,
    size,
    markPrice,
    rate,
    amount,
    asset: 'USDC',
  }));
  const open = orders.map(({ ref, trigger, ...order }) => ({
    symbol,
    ...order,
    trigger: trigger ? { ...trigger, triggeredAt: trigger.triggeredAt == null ? null : at(trigger.triggeredAt) } : null,
    venueClientOrderId: 'test-' + which + '-' + ref,
    venueOrderId: String(3000 + ref),
    locked: '0',
    lockedAsset: 'USDC',
    placedAt: at(parts[0][1]),
    updatedAt: at(0),
  }));
  return { fills, positions: held ? [{ symbol, ...held }] : [], 'funding-payments': payments, 'orders/open': open };
}
async function prepare(page, phone) {
  test.setTimeout(260000);
  page.setDefaultTimeout(24000);
  const { privateKey, owner } = await wallet(btc);
  await openToTrade(page, run.read().listed, privateKey, 15000);
  if (phone) await page.setViewportSize({ width: 393, height: 852 });
  const state = { which: null, cut: false, reads: 0 };
  const clock = Date.now() - 1500;
  await page.route(/\/api\/v1\/venue\/(positions|fills|orders\/open|funding-payments|account-summary)\b/, async (route) => {
    const path = new URL(route.request().url()).pathname.split('/venue/')[1];
    if (state.cut) return route.abort('connectionreset');
    if (state.which === null || path === 'account-summary') return route.continue();
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const body = await response.json();
    const field = body.value === undefined ? body.data : body;
    if (!Array.isArray(field?.value)) throw Error('not a TEST list ' + path);
    const data = snapshot(state.which, clock, state.entry);
    field.value = data[path];
    if (path === 'fills') state.reads++;
    return route.fulfill({ response, json: body });
  });
  const visit = async (path) => {
    await page.goto(path);
    await expectFront(page, 'next');
    await expect(page.locator('html[data-phone]')).toHaveCount(phone ? 1 : 0);
  };
  return { state, visit, owner };
}
const log = (name, words) =>
  console.log(
    'screen',
    name,
    title(words)
      .replace(/0x[a-fA-F0-9]+/g, '…')
      .replace(/\S+@\S+/g, '…')
      .slice(0, 680),
  );
const line = async (page, name) => {
  const anchor = page.getByText(name, { exact: true }).filter({ visible: true }).last();
  await expect(anchor).toBeVisible({ timeout: 30000 });
  return title(await anchor.locator('..').innerText());
};
const dollars = (a) => {
  const [h, d = ''] = a.replace('-', '').split('.');
  const n = (BigInt(h) * 1000n + BigInt(d.padEnd(3, '0').slice(0, 3)) + 5n) / 10n;
  return (a.startsWith('-') ? '−' : '+') + '$' + n / 100n + '.' + String(n % 100n).padStart(2, '0');
};
const centsShown = (words) => {
  const [figure] = words.match(/[+−]\$[\d.,]+/g) ?? [];
  expect(figure).toBeTruthy();
  return dollars(figure.replace('−', '-').replace(/[+$,]/g, ''));
};
test.afterEach(async ({ page }, info) => {
  if (info.status === info.expectedStatus || page.isClosed()) return;
  const lines = await page
    .locator('body')
    .innerText({ timeout: 1300 })
    .catch(() => '');
  const relevant = lines
    .split('\n')
    .filter(
      (line) =>
        /BTC|HYPE|trade|stop|filled|short|worth|allow|result|hold|review|not |read|unknown|again|wait|open|close|funding|position|fail|Activity|reach|whole|order|protect|[+−]\$/i.test(
          line,
        ) && !/0x|@|code|key|account|wallet address|id[: ]|[a-zA-Z0-9-_]{28}/i.test(line),
    );
  log('TEST words', relevant.slice(-24).join(' / '));
});
for (const phone of [false, true]) {
  const layout = phone ? 'phone' : 'desktop';
  test(layout + ' reads the two closes and opens their own Activity details', async ({ page }) => {
    const { state, visit } = await prepare(page, phone);
    state.which = 520;
    await visit('/money/activity');
    const rows = page.locator(phone ? '.told' : '.a-line > button[data-line]');
    await expect.poll(() => rows.count(), { timeout: 35000 }).toBeGreaterThan(3);
    log(layout + ' list 520', (await rows.allInnerTexts()).slice(0, 6).join(' / '));
    const [gain, loss] = fixtures[520].ended.map(dollars);
    for (const [i, amount] of [
      [1, loss],
      [0, gain],
    ]) {
      const row = rows.filter({ hasText: amount }).first();
      await expect(row).toBeVisible({ timeout: 12000 });
      log(layout + ' selected 520', await row.innerText());
      await row.click();
      if (phone) {
        const result = await line(page, 'Brought, all costs inside');
        log(layout + ' phone result', result);
        expect(result).toContain(amount);
        await visit('/money/activity');
      } else {
        const detail = page.locator('.a-line.open');
        await expect(detail.getByRole('button', { name: /The whole trade/ })).toBeVisible();
        const proof = detail.locator('.s-steps').first();
        await expect(proof).toContainText('52,013', { timeout: 30000 });
        if (i === 1) {
          await expect(proof).toContainText('53,345');
          await expect(proof).toContainText('0.00345 at 52,013');
          await expect(proof).not.toContainText('49,989');
        } else {
          await expect(proof).not.toContainText('53,345');
          await expect(proof).toContainText('0.00135 at 52,013');
        }
        const steps = await detail.locator('.s-steps').first().innerText();
        log(layout + ' detail ' + i, steps);
        expect(steps).toContain(amount);
        await detail.getByRole('button', { name: /The whole trade/ }).click();
        const result = await line(page, 'What came out');
        log(layout + ' deal ' + i, result);
        expect(result).toContain(amount);
        await visit('/money/activity');
      }
    }
    expect(state.reads).toBeGreaterThan(0);
  });
  test(layout + ' reads a repeated position size, an interrupted read and a gap past the stop', async ({ page }) => {
    const { state, visit } = await prepare(page, phone);
    state.which = 287;
    await visit('/deal/HYPE-PERP');
    const partial = await line(page, 'Closed so far');
    const total = await line(page, 'All of it now');
    log(layout + ' 287', [partial, await line(page, 'Fees'), await line(page, 'Funding'), total].join(' / '));
    expect.soft(centsShown(partial)).toBe(dollars(fixtures[287].closed));
    expect.soft(centsShown(total)).toBe(dollars(fixtures[287].marked));
    expect.soft(total).toContain('−$210.9758');
    state.which = 'armed';
    await visit('/deal/BTC-PERP');
    const before = await line(page, 'Protected now');
    log(layout + ' armed', before);
    expect.soft(before).toContain('98,000');
    state.which = 'gap';
    await visit('/deal/BTC-PERP');
    const gap = await line(page, 'Protected now');
    log(layout + ' gap', [gap, await line(page, 'Closed so far'), await line(page, 'All of it now')].join(' / '));
    const whole = await line(page, 'All of it now');
    expect.soft(centsShown(whole)).toBe(dollars(fixtures.gap.marked));
    expect.soft(whole).toContain('−$76.6776');
    expect.soft(gap).toContain('nothing, it has no stop');
    expect(centsShown(await line(page, 'Closed so far'))).toBe(dollars(fixtures.gap.closed));
    state.cut = true;
    await visit('/deal/BTC-PERP');
    const down = page
      .getByText(
        /could not be read|can't be read|not available|unavailable|couldn.t|no answer|not read|lost|cannot read|can.t tell|could not get|not known|can.t read|connection|not reachable|try again|didn.t answer|not coming through/i,
      )
      .filter({ visible: true })
      .first();
    await expect(down).toBeVisible({ timeout: 35000 });
    log(layout + ' offline', await down.innerText());
    await expect(page.getByText('All of it now', { exact: true })).toHaveCount(0);
    await expect(page.getByText('BTC is closed', { exact: true })).toHaveCount(0);
    state.cut = false;
    await visit('/deal/BTC-PERP');
    expect(await line(page, 'Protected now')).toContain('nothing, it has no stop');
  });
  test(layout + ' opens a short and reads a two-price execution on the signed receipt', async ({ page }) => {
    const { state, visit, owner } = await prepare(page, phone);
    await visit('/coin/BTC');
    const action = (name) => page.getByRole('button', { name, exact: true }).filter({ visible: true }).first();
    await action('Short').click();
    await page.getByRole('textbox', { name: /^Worth/ }).fill('1200');
    const stop = page.getByRole('textbox', { name: /^Stop(, a price| price)/ });
    await stop.fill('62000');
    await stop.blur();
    async function permit(name) {
      const sheet = page.getByRole('dialog').filter({ visible: true }).last();
      const goal = sheet.getByRole('button', { name }).filter({ visible: true }).first();
      const more = sheet
        .getByRole('button', { name: /^(Allow trading|Agree to the fee|Allow stops|Open your wallet)(?:\s*↵)?$/i })
        .filter({ visible: true })
        .first();
      const ready = async (b) => (await b.isVisible()) && (await b.isEnabled({ timeout: 350 }).catch(() => false));
      const sent = new Set();
      for (let i = 0; i < 8; i++) {
        await expect.poll(async () => (await ready(goal)) || (await ready(more)), { timeout: 32000 }).toBe(true);
        if (await ready(goal)) return goal;
        // A prior permission often arrives while the sheet scrolls to its action. Wait for the actual button.
        if (
          !(await more.click({ trial: true, timeout: 2000 }).then(
            () => true,
            () => false,
          ))
        )
          continue;
        if (await ready(goal)) return goal;
        const prompt = await more.textContent({ timeout: 1500 }).catch(() => null);
        if (prompt === null) continue;
        expect(sent.has(prompt)).toBe(false);
        try {
          await more.click({ timeout: 3000 });
          sent.add(prompt);
        } catch (e) {
          if (await more.isVisible()) throw e;
        }
        await expect
          .poll(
            async () =>
              (await ready(goal)) || !(await more.isVisible()) || (await more.textContent({ timeout: 500 }).catch(() => null)) !== prompt,
            { timeout: 25000 },
          )
          .toBe(true);
      }
      throw Error('the wallet did not finish');
    }
    await (await permit(/^Review(?:\s*↵)?$/i)).click();
    const hold = await permit(/^Hold to short BTC$/i);
    const words = await page.locator('body').innerText();
    const risk = words.split('\n').filter((l) => /slip|stop|reach|further|guarantee|at most|loss|beyond|lose/i.test(l));
    log(layout + ' review', risk.join(' / '));
    expect(risk.length).toBeGreaterThan(0);
    expect.soft(words).toContain('68,200');
    expect(words).not.toMatch(/lose at most|most you can lose|maximum loss/i);
    await page.route('**/api/v1/venue/submit', async (route) => {
      const response = await route.fetch();
      const entries = (await venueRecord(owner, '/order-history')).value.filter(({ order }) => !order.trigger);
      if (entries.length) {
        state.entry = entries[0].order.venueClientOrderId;
        state.which = 0;
      }
      await route.fulfill({ response });
    });
    await hold.click({ delay: 1300 });
    await expect.poll(() => state.reads, { timeout: 35000 }).toBeGreaterThan(0);
    await expect(
      page
        .getByText(/BTC short is open/i)
        .filter({ visible: true })
        .first(),
    ).toBeVisible({ timeout: 30000 });
    await expect(
      page
        .getByText(/0\.02 BTC at 49,994\.5/)
        .filter({ visible: true })
        .first(),
    ).toBeVisible({ timeout: 24000 });
    const answer = (await page.locator('body').innerText())
      .split('\n')
      .filter((l) =>
        /is closed|is open|0\.02 BTC|49,99|protected now|nothing, it has no stop/.test(l.toLowerCase().replace(/btc/g, 'BTC')),
      );
    log(layout + ' signed receipt', answer.join(' / '));
    await expect(page.getByText('BTC is closed', { exact: true })).toHaveCount(0);
    const total = await line(page, 'Worth');
    log(layout + ' worth', total);
    expect(total).toContain('$999.89');
    const alone = await line(page, 'This close alone');
    log(layout + ' closing result', alone);
    expect(alone).toContain('−$0.28');
    await expect(page.getByText('−$0.51', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  });
}
