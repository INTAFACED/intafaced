import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { DEMO_NOW, demoAnswer } from '../../../../../../tests/demo-world/index.mjs';
import { LOADING } from '../../../../../../tests/demo-world/page.mjs';
import { openDesk, useDemoNode } from '../testing/desk-fit.test-util.mjs';

useDemoNode();
test.describe.configure({ mode: 'parallel' });
const dir = process.env.PERPS_FIT_SHOTS;
const SIZES = [
  [1440, 900],
  [2560, 1440],
  [5120, 1440],
];
const census = () => {
  const rows = {};
  const name = (el) =>
    el.tagName.toLowerCase() +
    (typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : '') +
    (el.dataset?.testid ? '#' + el.dataset.testid : '');
  for (const el of document.querySelectorAll('.pd *')) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) continue;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.opacity === '0') continue;
    const panel = el.closest('section.pd-panel')?.dataset.type ?? 'room';
    const add = (kind, value) => {
      const key = `${panel}|${kind}|${value}`;
      rows[key] ??= { n: 0, at: [] };
      rows[key].n++;
      if (rows[key].at.length < 4) rows[key].at.push(`${name(el)} < ${name(el.parentElement)}`);
    };
    for (const part of [null, '::before', '::after']) {
      const p = part ? getComputedStyle(el, part) : s;
      if (part && (p.content === 'none' || p.content === 'normal')) continue;
      if (p.backgroundColor !== 'rgba(0, 0, 0, 0)') add('bg', p.backgroundColor);
      if (p.backgroundImage !== 'none') add('img', p.backgroundImage.slice(0, 160));
    }
    if (s.borderTopWidth !== '0px' || s.borderBottomWidth !== '0px')
      add('edge', s.borderBottomWidth !== '0px' ? s.borderBottomColor : s.borderTopColor);
    const says = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (says || el.matches('input,select,textarea')) {
      add('ink', s.color);
      add('face', s.fontFamily);
      add('size', `${s.fontSize}/${s.fontWeight}`);
      if (el.scrollWidth > el.clientWidth + 1 && s.overflowX !== 'visible' && s.overflowX !== 'auto')
        add('cut', el.textContent.slice(0, 40));
    }
    if (el.matches('button,input:not([type=checkbox],[type=radio],[type=range]),select'))
      add('control', `${Math.round(r.height)} r${s.borderRadius}`);
  }
  return rows;
};
const outsideTheDesksOwnSet = () => {
  const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (colour) => {
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = colour;
    paint.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = paint.getImageData(0, 0, 1, 1).data;
    return { at: [r, g, b], a: a / 255 };
  };
  const desk = document.querySelector('.pd');
  const role = (name) => rgba(getComputedStyle(desk).getPropertyValue(`--ds-summit-${name}`).trim()).at;
  const greys = ['ground', 'chart', 'raised', 'muted', 'secondary', 'text'].map(role);
  const hues = ['bid', 'ask', 'candle-up', 'candle-down', 'link-amber', 'link-blue', 'link-red'].map(role);
  const away = (p, a, b) => {
    const d = b.map((v, i) => v - a[i]);
    const long = d.reduce((n, v) => n + v * v, 0);
    const t = long ? Math.min(1, Math.max(0, d.reduce((n, v, i) => n + v * (p[i] - a[i]), 0) / long)) : 0;
    return Math.hypot(...p.map((v, i) => v - a[i] - t * d[i]));
  };
  const own = ({ at, a }) =>
    greys.some((grey) => [...greys, ...hues].some((other) => away(at, grey, other) <= 2 + (a < 1 ? 3 / Math.max(a, 0.02) : 0)));
  const white = ({ at }) => Math.min(...at) >= 250;
  const darkest = Math.min(...role('chart'));
  const face = getComputedStyle(desk).fontFamily.split(',')[0];
  const found = new Map();
  for (const el of desk.querySelectorAll('*')) {
    const box = el.getBoundingClientRect();
    if (!box.width || !box.height || el.closest('.lt-sr, .lit-sr, canvas, [data-own-colour]')) continue;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.opacity === '0') continue;
    const widget = el.closest('section.pd-panel')?.dataset.type ?? 'room';
    const name = el.dataset.testid ?? (typeof el.className === 'string' && el.className.split(' ')[0]) ?? '';
    const say = (what, value) =>
      found.set(`${widget}: ${what} ${value}`, `${el.tagName.toLowerCase()} ${name || el.parentElement.className}`);
    for (const part of [null, '::before', '::after']) {
      const drawn = part ? getComputedStyle(el, part) : style;
      if (part && ['none', 'normal'].includes(drawn.content)) continue;
      const ground = rgba(drawn.backgroundColor);
      if (ground.a === 0) continue;
      if (!own(ground) && !white(ground)) say('background', drawn.backgroundColor);
      else if (ground.a === 1 && widget !== 'room' && Math.max(...ground.at) < darkest) say('black slab', drawn.backgroundColor);
    }
    const speaks = [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim());
    if (!speaks) continue;
    const ink = rgba(style.color);
    if (ink.a && !own(ink) && !white(ink)) say('text colour', style.color);
    if (style.fontFamily.split(',')[0] !== face) say('typeface', style.fontFamily.split(',')[0]);
  }
  return [...found].map(([what, where]) => `${what} on ${where}`).sort();
};
const still = (page) =>
  expect
    .poll(() =>
      page.evaluate(
        () =>
          document.getAnimations().filter((one) => one.timeline === document.timeline && one.effect?.getTiming().iterations !== Infinity)
            .length,
      ),
    )
    .toBe(0);
const shoot = async (page, name, panels = false) => {
  await still(page);
  await page.screenshot({ path: `${dir}/${name}.png` });
  writeFileSync(`${dir}/${name}.json`, JSON.stringify(await page.evaluate(census)));
  if (!panels) return;
  for (const panel of await page.locator('section.pd-panel').filter({ visible: true }).all())
    await panel.screenshot({ path: `${dir}/${name}-${await panel.getAttribute('data-type')}.png` }).catch(() => {});
};
const atEverySize = async (page, name, panels) => {
  const outside = await page.evaluate(outsideTheDesksOwnSet);
  if (dir)
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await shoot(page, `${name}-${width}`, panels && width === 1440);
    }
  expect(outside, 'use a role of the desk (summit.css), never a colour or typeface of the widget’s own').toEqual([]);
};

const settled = async (page) => {
  await expect(page.getByTestId('perps-bar')).toBeVisible({ timeout: 60_000 });
  const connect = page.getByRole('button', { name: /^(Connect|Use) Demo Wallet/ }).first();
  if (await connect.isVisible()) await connect.click();
  await page.waitForFunction((loading) => !document.querySelector(loading), LOADING, { timeout: 30_000 }).catch(() => {});
  await still(page);
};

// Catches: a colour of the app or of an older look left in one widget; each is a valid colour, so only the drawn page tells.
for (const preset of dir ? ['summit', 'chart-focus', 'two-charts', 'scanner', 'pnl', 'options'] : ['summit'])
  test(`the ${preset} layout draws only with the desk's own colours and typeface`, async ({ page }) => {
    await openDesk(page, 1440, 900);
    await settled(page);
    if (preset !== 'summit') await page.locator(`[data-testid^="perps-layout-${preset}"] .tab-main`).first().click();
    await settled(page);
    await atEverySize(page, `p-${preset}`, true);
  });

// Catches: the finish reaching the perpetuals desk only, so spot keeps the older surfaces; both use the same widgets.
test("the spot desk draws only with the desk's own colours and typeface", async ({ page }) => {
  await openDesk(page, 1440, 900, async () => {}, '/trade/spot/PURR-USDC');
  await settled(page);
  await atEverySize(page, 'p-spot', true);
});

const STARTS_WITH = 'positions';
const WIDGETS = [
  ['account', 'asset', 'closed-trades', 'social', 'option-payoff'],
  ['pnl', 'scanner', 'tape', 'depth', 'orders'],
  ['option-chain', 'watchlist', 'chart', 'order-entry'],
];
// Catches: a widget no preset layout shows, or one new to the gallery, drawn in colours of its own.
for (const [i, group] of WIDGETS.entries())
  test(`the widgets ${group.join(', ')} draw only with the desk's own colours and typeface`, async ({ page }) => {
    await openDesk(page, 1440, 900, async () => {}, '/trade/futures?layout=trade');
    await settled(page);
    await page.getByTestId('perps-layout-add').click();
    await page.getByTestId('perps-preset-scratch').click();
    const gallery = page.getByTestId('perps-gallery');
    for (const type of group) {
      const card = page.getByTestId(`perps-gallery-${type}`);
      if (!(await card.isVisible())) await page.getByTestId('perps-panel-add').click();
      await card.waitFor();
      const offered = await gallery
        .getByRole('button')
        .evaluateAll((cards) => cards.map((one) => one.dataset.testid.slice('perps-gallery-'.length)));
      expect(
        offered.filter((one) => one !== STARTS_WITH && !WIDGETS.flat().includes(one)),
        'a widget new to the gallery is walked here too: add it to WIDGETS',
      ).toEqual([]);
      if (await card.isEnabled()) {
        await card.click();
        await expect(page.locator(`section.pd-panel[data-type="${type}"]`)).toBeVisible();
      } else await page.keyboard.press('Escape');
    }
    await still(page);
    await atEverySize(page, `w-${i}`, true);
  });

const reviewable = async (page) => {
  await page.route(/\/api\/v1\/venue\/status(\?|$)/, (route) => {
    const r = route.request();
    const answer = demoAnswer(r.url(), r.method(), r.postData(), { signedIn: true, now: DEMO_NOW });
    if (!answer) return route.fallback();
    return route.fulfill({ status: answer.status, json: { ...answer.json, tradesSignedBy: 'owner_wallet' } });
  });
  await page.route(/\/api\/v1\/venue\/preview(\?|$)/, (route) => {
    const { intent } = route.request().postDataJSON();
    const status = demoAnswer('http://demo/api/v1/venue/status', 'GET', null, { signedIn: true, now: DEMO_NOW });
    const known = (value) => ({ known: true, value });
    return route.fulfill({
      json: {
        venueId: status.json.venue.id,
        asOf: new Date(DEMO_NOW).toISOString(),
        value: {
          symbol: intent.symbol,
          kind: 'perpetual',
          lock: { asset: 'USDC', amount: '58.843' },
          role: 'taker',
          venueFee: known({ asset: 'USDC', amount: '0.264794' }),
          builderFee: known({ asset: 'USDC', amount: '0.058843' }),
          perpetual: { leverageBps: 100000, marginMode: 'cross', initialMargin: known('58.843'), liquidationPrice: known('53500') },
        },
      },
    });
  });
};

// Catches: a menu that opens sliced by its panel, or a dialog in the app's colours; a walk that only takes pictures passes both.
test("every menu, dialog and the order review open, and draw only with the desk's own colours and typeface", async ({ page }) => {
  test.slow();
  await openDesk(page, 1440, 900, () => reviewable(page));
  await settled(page);
  const chart = page.getByTestId('perps-chart');
  const press = (id) => () => page.getByTestId(id).click();
  const key = (keys) => () => page.keyboard.press(keys);
  const outside = [];
  for (const [name, open, opened] of [
    ['gallery', press('perps-panel-add'), page.getByTestId('perps-gallery')],
    ['layout-add', press('perps-layout-add'), page.getByTestId('perps-presets')],
    ['panel-menu', () => chart.getByRole('button', { name: 'Panel menu' }).click(), page.getByTestId('perps-chart-bar-replay')],
    ['interval', press('perps-chart-interval'), page.locator('.cc-interval-menu')],
    ['studies', press('perps-chart-studies'), page.getByTestId('perps-fly-studies')],
    ['drawings', press('perps-chart-drawings'), page.getByTestId('perps-fly-drawings')],
    ['chart-search', () => chart.locator('input.chart-symbol').click(), page.getByTestId('perps-chart-search')],
    ['market-search', press('perps-watchlist-add'), page.getByRole('dialog', { name: 'Search markets' })],
    ['watchlist-switch', press('perps-watchlist-switch'), page.getByTestId('perps-watchlist-menu')],
    ['alerts', press('perps-alerts-bell'), page.getByTestId('perps-alerts')],
    ['settings', key(','), page.getByTestId('perps-settings')],
    ['shortcuts', key('Control+/'), page.getByTestId('perps-shortcuts')],
    [
      'review',
      async () => {
        const ticket = page.getByTestId('perps-ticket').filter({ visible: true }).first();
        await ticket.getByRole('textbox', { name: /^Size/ }).fill('0.01');
        await ticket.getByRole('button', { name: 'Review long' }).click();
      },
      page.locator('dialog:modal').getByRole('button', { name: 'Open long' }),
    ],
  ]) {
    await open();
    await expect(opened, `${name} opens`).toBeVisible();
    await still(page);
    const sliced = await opened.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return [box.top + 6, box.bottom - 6].filter((y) => !el.contains(document.elementFromPoint(box.left + box.width / 2, y))).length;
    });
    expect(sliced, `${name} lies whole over the desk, its first and last lines uncovered`).toBe(0);
    outside.push(...(await page.evaluate(outsideTheDesksOwnSet)).map((found) => `${name} > ${found}`));
    if (dir) await shoot(page, `m-${name}`);
    await expect(async () => {
      await page.keyboard.press('Escape');
      await expect(opened).toBeHidden({ timeout: 1000 });
    }, `${name} closes on Escape`).toPass();
  }
  expect(outside, 'use a role of the desk (summit.css), never a colour or typeface of the menu’s own').toEqual([]);
});
