import { node, showPart, useDemoNode, connectDeskWallet } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';
import { LOADING, prepareDemoPage } from '../../../../../../tests/demo-world/page.mjs';
import { testChain } from '../../options/fixtures.ts';

useDemoNode();

const OPTIONS_POLICY = {
  socket: 'socket.options-settlement-asset-law',
  settlementLawUnsetCode: 'trade.options_settlement_law_unset',
  fixingUnconfiguredCode: 'trade.options_fixing_unconfigured',
  termsIncompleteCode: 'trade.options_terms_incomplete',
  settlementAssetLawStamped: false,
  settlementFixingConfigured: false,
  statusLine: 'TEST',
  residual: 'TEST',
  blockers: ['settlement_asset_law', 'settlement_fixing', 'european_terms'],
  allowed: {
    nonOptionsListing: true,
    optionsListing: false,
    optionsOrders: true,
    paperOptionsOrders: true,
    liveOptionsOrders: false,
  },
  europeanOnly: true,
  fullCollateralV1: true,
  inventsLiveSet: false,
  inventsSettlementAsset: false,
  inventsIvSurface: false,
  ordersStillRefuseUntilEngine: false,
  liveOrdersStillRefuse: true,
  paperEngine: true,
};

const OPTIONS_CATALOGUE = {
  rows: testChain
    .filter((m) => m.strike)
    .map((m) => ({
      marketId: m.symbol,
      symbol: m.symbol,
      underlying: m.base,
      expiry: m.expiryDatetime,
      strike: m.strike,
      type: m.optionType,
      style: 'european',
      settlement: 'TEST',
      bid: '1830',
      ask: '1890',
      iv: '0.54',
      openInterest: '845',
      volume: '312',
      chanceOfProfit: { buy: '0.2178', sell: '0.7805' },
      delta: '0.3301',
      test: true,
      quoteSource: null,
      quoteReason: 'no_quote_feed',
    })),
  nextCursor: null,
  reason: 'trade.options_settlement_law_unset',
  quoteReason: 'no_quote_feed',
};

for (const { width, height } of [
  { width: 1710, height: 985 },
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
])
  test(`desk at ${width}x${height}: the options chain, asset panel and scanner take the redesign's type and sizes, nothing cut`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await prepareDemoPage(page, {
      signedIn: true,
      node: node.url,
      refusal: { code: 'perps_fit.no_answer', message: 'The demo world has no answer for this call.' },
    });
    await page.route(/\/api\/v1\/markets(\?|$)/, (route) => route.fulfill({ json: testChain }));
    await page.route(/\/options\.policy(\?|$)/, (route) => route.fulfill({ json: { result: { data: OPTIONS_POLICY } } }));
    await page.route(/\/options\.catalogue(\?|$)/, (route) => route.fulfill({ json: { result: { data: OPTIONS_CATALOGUE } } }));
    await page.route(/\/api\/v1\/ohlcv\/TEST-BTC-/, (route) => route.fulfill({ json: [] }));
    await page.goto('/trade/futures');
    await connectDeskWallet(page);
    await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 10_000 }).catch(() => {});
    const shot = (name) =>
      process.env.PERPS_FIT_SHOTS ? page.screenshot({ path: `${process.env.PERPS_FIT_SHOTS}/${name}-${width}.png` }) : undefined;

    const looks = (where) =>
      where.evaluateAll((all) =>
        all.map((el) => {
          const s = getComputedStyle(el);
          const r = el.getBoundingClientRect();
          const colour = (name) => {
            const probe = document.createElement('span');
            probe.style.color = `var(${name})`;
            el.append(probe);
            const value = getComputedStyle(probe).color;
            probe.remove();
            return value;
          };
          return {
            width: Math.round(r.width),
            height: Math.round(r.height),
            start: r.left,
            end: r.right,
            top: r.top,
            bottom: r.bottom,
            text: el.textContent,
            size: s.fontSize,
            weight: s.fontWeight,
            color: s.color,
            background: s.backgroundColor,
            radius: s.borderTopLeftRadius,
            pad: s.paddingTop,
            across: [s.paddingInlineStart, s.paddingInlineEnd],
            align: s.textAlign,
            cut: el.scrollWidth > el.clientWidth + 0.5,
            text1: colour('--lit-text-1'),
            text2: colour('--lit-text-2'),
            up: colour('--lit-up'),
          };
        }),
      );
    const look = async (where) => (await looks(where.first()))[0];

    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Options', exact: true }).click();
    if (width < 1024) await showPart(page, 'Options');
    const chain = page.getByTestId('perps-option-chain');
    const contract = chain.locator('[data-symbol="TEST-BTC-25DEC26-60000-C"]');
    await expect(contract.getByRole('button', { name: /at 1,890 DEMO$/ })).toBeVisible();
    await contract.scrollIntoViewIfNeeded();
    await shot('redesign-chain');
    const panel = await chain.boundingBox();
    const inPanel = (box, what) => {
      expect(box.start, what).toBeGreaterThanOrEqual(panel.x - 0.5);
      expect(box.end, what).toBeLessThanOrEqual(panel.x + panel.width + 0.5);
    };

    const tabs = await looks(page.locator('.chain-tab'));
    await expect(page.getByRole('radiogroup', { name: 'Options chain view' }).getByRole('radio', { name: 'Chain' })).toBeChecked();
    expect(tabs.map((one) => [one.height, one.weight])).toEqual(
      tabs.map((_, i) => (width < 1024 ? [24, i === 0 ? '700' : '400'] : [32, i === 0 ? '560' : '470'])),
    );
    const head = await look(chain.locator('.chain-head'));
    expect([head.height, head.size, head.weight, head.color]).toEqual(
      width < 1024 ? [40, '13px', '700', head.text2] : [40, '11px', '500', head.text2],
    );
    for (const cell of await looks(chain.locator('.chain-head .chain-cell'))) expect(cell.cut, JSON.stringify(cell)).toBe(false);
    const row = await contract.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        columns: s.gridTemplateColumns.split(' ').map((one) => Math.round(parseFloat(one))),
        pad: [s.paddingInlineStart, s.paddingInlineEnd],
      };
    });
    expect(new Set(row.columns.slice(2, 6)).size, JSON.stringify(row)).toBe(1);
    if (width > 1000) {
      expect(row.columns[0]).toBe(32);
      expect(row.pad).toEqual(['16px', '26px']);
    }
    const strike = await look(contract.locator('.chain-strike'));
    expect([strike.weight, strike.cut]).toEqual(['700', false]);
    for (const cell of await looks(contract.locator('.pdo-figure')))
      expect([cell.align, cell.cut], JSON.stringify(cell)).toEqual(['end', false]);
    const ask = await look(contract.locator('.chain-ask'));
    expect(ask.width).toBeGreaterThanOrEqual(50);
    expect(ask.height).toBeGreaterThanOrEqual(32);
    expect([ask.radius, ask.weight, ask.cut]).toEqual(['4px', '700', false]);
    inPanel(ask, 'ask');
    if ((await chain.locator('.chain-atm').count()) === 0)
      await contract.evaluate((row) =>
        row.insertAdjacentHTML(
          'afterend',
          '<div class="chain-atm" role="row"><span role="cell"><button type="button" class="chain-atm-price lt-num">58,847.0</button></span></div>',
        ),
      );
    const atm = await chain.locator('.chain-atm').evaluate((el) => {
      const rule = getComputedStyle(el, '::before');
      return { height: Math.round(el.getBoundingClientRect().height), rule: [rule.borderTopWidth, rule.borderTopStyle] };
    });
    expect(atm).toEqual({ height: 40, rule: ['2px', 'dotted'] });
    const pill = await look(chain.locator('.chain-atm-price'));
    expect(pill.height).toBe(32);
    expect(pill.width).toBeGreaterThanOrEqual(66);
    expect([pill.weight, pill.cut]).toEqual(['700', false]);
    const controls = await chain.locator('.lo-chain-controls').boundingBox();
    expect(Math.round(controls.height)).toBe(48);
    for (const name of ['Buy or sell', 'Call or put']) {
      const track = await look(chain.getByRole('radiogroup', { name }));
      expect([track.height, track.pad], name).toEqual([32, '4px']);
      if (width > 1000) expect(track.width, name).toBe(159);
      inPanel(track, name);
      const chosen = await look(chain.getByRole('radiogroup', { name }).locator('.pdo-switch:has(> input:checked)'));
      expect([chosen.height, chosen.weight, chosen.color, chosen.cut], name).toEqual([24, '700', chosen.text1, false]);
      expect(chosen.background, name).not.toBe(chosen.up);
      const other = await look(chain.getByRole('radiogroup', { name }).locator('.pdo-switch:has(> input:not(:checked))'));
      expect(other.cut, name).toBe(false);
    }
    inPanel(await look(chain.getByLabel('Expiry')), 'expiry');
    // Catches: the chain's controls row losing S02's rule above the headings, or its expiry list a second mark or a grey
    const mark = await chain.evaluate((root) => {
      const row = getComputedStyle(root.querySelector('.lo-chain-controls'));
      const select = root.querySelector('.lo-chain-controls select');
      const svg = root.querySelector('.lo-chain-controls .lo-select-chev svg');
      const box = (el) => el.getBoundingClientRect();
      return {
        rule: [row.borderBlockEndWidth, row.borderBlockEndStyle, row.borderBlockEndColor],
        headRule: getComputedStyle(root.querySelector('.chain-head')).borderBlockEndColor,
        size: [box(svg).width, box(svg).height].map(Math.round),
        filled: getComputedStyle(svg.querySelector('path')).fill !== 'none',
        colour: getComputedStyle(svg).color === getComputedStyle(select).color,
        drawnChevron: getComputedStyle(select.closest('.lo-select-wrap'), '::after').content,
        endGap: Math.round(box(select).right - box(svg).right),
        level: Math.abs(box(svg).top + box(svg).height / 2 - (box(select).top + box(select).height / 2)) <= 0.5,
      };
    });
    expect(mark).toEqual({
      rule: ['1px', 'solid', mark.headRule],
      headRule: mark.headRule,
      size: [7, 12],
      filled: true,
      colour: true,
      drawnChevron: 'none',
      endGap: 13,
      level: true,
    });
    // Catches: Strike's sort mark drawn as a thin stroked arrow smaller than S02's, or set apart from its word by more or
    const sort = await chain.evaluate((root) => {
      const key = root.querySelector('.pdo-sort');
      const svg = key.querySelector('svg');
      const words = document.createRange();
      words.selectNodeContents([...key.childNodes].find((one) => one.nodeType === 3 && one.textContent.trim()));
      const box = svg.getBoundingClientRect();
      return {
        size: [box.width, box.height].map(Math.round),
        filled: getComputedStyle(svg.querySelector('path')).fill !== 'none',
        stroked: getComputedStyle(svg.querySelector('path')).stroke !== 'none',
        colour: getComputedStyle(svg).color === getComputedStyle(key).color,
        gap: Math.round(box.left - words.getBoundingClientRect().right),
      };
    });
    expect(sort).toEqual({ size: [9, 10], filled: true, stroked: false, colour: true, gap: 6 });

    await page.getByTestId('perps-layouts').getByRole('button', { name: 'Scanner', exact: true }).click();
    if (width < 1024) await showPart(page, 'Markets');
    const asset = page.getByTestId('perps-asset');
    const scanner = page.getByTestId('perps-scanner');
    await expect(asset.locator('.scan-name')).toBeVisible();
    await expect(scanner.locator('.scan-title')).toBeVisible();
    await asset.scrollIntoViewIfNeeded();
    await shot('redesign-asset');
    const name = await look(asset.locator('.scan-name'));
    expect([name.size, name.weight]).toEqual(width < 1024 ? ['21px', '400'] : ['13px', '540']);
    const price = await look(asset.locator('.scan-price'));
    expect([price.size, price.weight]).toEqual([width < 1024 ? '21px' : '20px', '500']);
    for (const one of await looks(asset.locator('.scan-trade-btn'))) expect([one.weight, one.cut]).toEqual(['700', false]);
    const assetTabs = await looks(asset.locator('.scan-tab'));
    expect(assetTabs.map((one) => [one.weight, one.color === one.text1, one.color === one.text2, one.cut])).toEqual([
      ['700', true, false, false],
      ['700', false, true, false],
      ['700', false, true, false],
      ['700', false, true, false],
      ['700', false, true, false],
    ]);
    for (const one of assetTabs) expect(one.across, one.text).toEqual(['16px', '16px']);
    await scanner.scrollIntoViewIfNeeded();
    await shot('redesign-scanner');
    const title = await look(width < 1024 ? scanner.locator('.scan-title') : scanner.locator('.scan-title [data-panel-title]'));
    expect([title.size, title.weight]).toEqual(width < 1024 ? ['21px', '400'] : ['13px', '550']);
    const words = await look(scanner.locator('.scan-empty p'));
    expect(words.size).toBe(width < 1024 ? '15px' : '13px');
    const box = await scanner.boundingBox();
    const inScanner = (part, what) => {
      const at = part.start === undefined ? { start: part.x, end: part.x + part.width, top: part.y, bottom: part.y + part.height } : part;
      expect(at.start, what).toBeGreaterThanOrEqual(box.x - 0.5);
      expect(at.end, what).toBeLessThanOrEqual(box.x + box.width + 0.5);
      expect(at.top, what).toBeGreaterThanOrEqual(box.y - 0.5);
      expect(at.bottom, what).toBeLessThanOrEqual(box.y + box.height + 0.5);
    };
    inScanner(await scanner.locator('.scan-title').boundingBox(), 'title');
    inScanner(await scanner.locator('.scan-empty p').boundingBox(), 'words');
    for (const chip of await looks(scanner.locator('.scan-chip'))) {
      expect([chip.height, chip.size, chip.weight, chip.cut], JSON.stringify(chip)).toEqual([
        24,
        width < 1024 ? '13px' : '11px',
        width < 1024 ? '700' : '540',
        false,
      ]);
      inScanner(chip, chip.text);
    }
  });
