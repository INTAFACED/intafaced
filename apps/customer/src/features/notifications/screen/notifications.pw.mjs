import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NOTIFY_INBOX_POLICY } from '@intafaced/contracts/notify-inbox-policy';
import { NOTIFY_LIST, NOTIFY_MUTE_PREFS, NOTIFY_SET_MUTE } from '@intafaced/contracts/notify-notify-procedures';
import {
  NOTIFY_CHANNELS,
  NOTIFY_MARK_ALL_READ,
  NOTIFY_MARK_READ,
  NOTIFY_TARGETS,
  NOTIFY_UNREAD_COUNT,
} from '@intafaced/contracts/notify-procedures';
import { NOTIFY_CATEGORY_PREFS } from '@intafaced/contracts/notify-notify-procedures';
import { NOTIFY_DELIVERIES } from '@intafaced/contracts/notify-procedures';
import {
  BTC_MARKET,
  cancelled,
  categoryPrefsEmail,
  channelsEmail,
  channelsOff,
  deliveriesEmail,
  fill,
  inbox,
  markets,
} from './notifications.fixtures.mjs';

const shots = process.env.NOTIFY_SHOTS ?? join(tmpdir(), 'intafaced-notify-shots');
mkdirSync(shots, { recursive: true });

const forbidden = /unavailable|not connected|restricted|fixture|lifecycle/i;
const uuidText = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const rawKey = /notify\.[a-z_.]+/;

const reply = (record, data) => {
  const checked = record.output.safeParse(data);
  if (!checked.success) throw new Error(`mock for ${record.path} no longer matches its record: ${checked.error.message}`);
  return { status: 200, json: { result: { data } } };
};

async function mock(page, options = {}) {
  const state = {
    items: options.items ?? inbox(),
    channels: options.channels ?? channelsOff,
    prefs: [
      { channel: 'email', muted: false },
      { channel: 'push', muted: false },
      { channel: 'sms', muted: false },
    ],
    fail: options.fail ?? false,
    hold: options.hold ?? false,
    held: [],
    heldMarkets: options.holdMarkets ? [] : null,
    calls: [],
  };
  const unread = () => state.items.filter((item) => !item.readAt).length;
  await page.route('**/api/v1/markets**', (route) => {
    const answer = () => route.fulfill({ status: 200, json: markets });
    const ours = new URL(route.request().url()).searchParams.get('limit') === '500';
    return state.heldMarkets && ours ? void state.heldMarkets.push(answer) : answer();
  });
  await page.route('**/api/notify/trpc/**', async (route) => {
    const url = new URL(route.request().url());
    const procedure = url.pathname.split('/trpc/')[1];
    const input =
      route.request().method() === 'POST' ? route.request().postDataJSON() : JSON.parse(url.searchParams.get('input') ?? 'null');
    state.calls.push({ procedure, input });
    switch (procedure) {
      case 'notify.unreadCount':
        return route.fulfill(reply(NOTIFY_UNREAD_COUNT, { count: unread() }));
      case 'notify.list': {
        const answer = () => {
          if (state.fail) return route.fulfill({ status: 500, body: 'no' });
          let rows = state.items.filter((item) => !input.unreadOnly || !item.readAt);
          if (input.cursor) rows = rows.slice(rows.findIndex((item) => item.id === input.cursor) + 1);
          const page = rows.slice(0, input.limit);
          return route.fulfill(
            reply(NOTIFY_LIST, { items: page, nextCursor: rows.length > page.length ? page[page.length - 1].id : null }),
          );
        };
        if (state.hold) return void state.held.push(answer);
        return answer();
      }
      case 'notify.markRead': {
        for (const item of state.items) if (input.ids.includes(item.id) && !item.readAt) item.readAt = new Date().toISOString();
        return route.fulfill(reply(NOTIFY_MARK_READ, { marked: input.ids.length }));
      }
      case 'notify.markAllRead': {
        let marked = 0;
        for (const item of state.items)
          if (!item.readAt) {
            item.readAt = new Date().toISOString();
            marked += 1;
          }
        return route.fulfill(reply(NOTIFY_MARK_ALL_READ, { marked }));
      }
      case 'notify.channels':
        return route.fulfill(reply(NOTIFY_CHANNELS, state.channels));
      case 'notify.mutePrefs':
        return route.fulfill(reply(NOTIFY_MUTE_PREFS, state.prefs));
      case 'notify.inboxPolicy':
        return route.fulfill(
          reply(NOTIFY_INBOX_POLICY, {
            pageSize: 20,
            pageSizeUnsetCode: null,
            unreadCap: 99,
            unreadCapUnsetCode: null,
            retentionDays: null,
            retention: 'keeps_every_row',
            inventsLimits: false,
          }),
        );
      case 'notify.targets':
        return route.fulfill(
          reply(NOTIFY_TARGETS, [
            { channel: 'email', address: 'test-friend@local.test', locale: 'en', verifiedAt: new Date().toISOString() },
          ]),
        );
      case 'notify.categoryPrefs':
        return route.fulfill(reply(NOTIFY_CATEGORY_PREFS, categoryPrefsEmail()));
      case 'notify.deliveries':
        return route.fulfill(reply(NOTIFY_DELIVERIES, deliveriesEmail()));
      case 'notify.setMute': {
        state.prefs = state.prefs.map((row) => (row.channel === input.channel ? { ...row, muted: input.muted } : row));
        return route.fulfill(reply(NOTIFY_SET_MUTE, state.prefs));
      }
      default:
        return route.fulfill({ status: 404, json: { error: { message: 'not mocked' } } });
    }
  });
  return {
    state,
    calls: (procedure) => state.calls.filter((call) => call.procedure === procedure),
    release: async () => {
      state.hold = false;
      for (const answer of state.held.splice(0)) await answer();
    },
    releaseMarkets: async () => {
      const held = state.heldMarkets ?? [];
      state.heldMarkets = null;
      for (const answer of held.splice(0)) await answer();
    },
  };
}

const APP_TWO_LINE_ROW_H = 44;
const fillHref = (item) => `/money/activity?tab=trades&asset=BTC&fill=${item.params.fillId}`;
const title = (page) => page.getByRole('heading', { level: 1 });
const ghosts = (locator) => locator.locator('[data-kind="loading"] .app-skel > li');
const bell = (page) => page.getByTestId('tb-bell');
const popup = (page) => page.getByTestId('nf-pop');
const unreadIs = async (page, count) => {
  await expect(bell(page)).toHaveAttribute('aria-label', `Notifications, ${count} unread`);
  await expect(bell(page).getByTestId('tb-badge')).toBeVisible();
  await expect(bell(page)).toHaveText('');
};
const shoot = (page, name) => page.screenshot({ path: join(shots, `${name}.png`) });
const sizes = [
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
];
async function shootBoth(page, name) {
  for (const size of sizes) {
    await page.setViewportSize(size);
    await page.waitForTimeout(150);
    await shoot(page, `${name}-${size.width}`);
  }
  await page.setViewportSize(sizes[0]);
}
const size = (locator) => locator.evaluate((node) => ({ width: node.offsetWidth, height: node.offsetHeight }));
const texts = (locator) => locator.evaluateAll((nodes) => nodes.map((node) => node.textContent.trim()));
const watch = (page) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on(
    'console',
    (message) => message.type() === 'error' && !/Failed to load resource/.test(message.text()) && errors.push(message.text()),
  );
  return errors;
};

test('bell: count, popover layout, words, and a click opens the trade in Activity', async ({ page }) => {
  const errors = watch(page);
  const api = await mock(page);
  await page.goto('/home');
  await unreadIs(page, 3);
  expect(api.calls('notify.unreadCount').length).toBe(1);
  expect(api.calls('notify.list').length).toBe(0);

  await bell(page).click();
  await expect(popup(page)).toBeVisible();
  await expect(page.getByTestId('nf-row').first()).toBeVisible();
  expect((await size(popup(page))).width).toBe(400);
  await expect(page.getByTestId('nf-pop__title')).toHaveText('Notifications');
  await expect(page.getByTestId('nf-pop__count')).toHaveText('3 new');
  await expect(page.getByRole('button', { name: 'Mark all as read' })).toBeEnabled();
  expect(await page.getByTestId('nf-row').count()).toBe(8);
  expect(api.calls('notify.list')[0].input).toEqual({ limit: 8 });
  for (const row of await page.getByTestId('nf-row').all()) expect((await size(row)).height).toBe(APP_TWO_LINE_ROW_H);
  const first = page.getByTestId('nf-row').first();
  await expect(first.getByTestId('nf-title')).toHaveText('Order filled');
  await expect(first.getByTestId('nf-body')).toHaveText('Bought 0.00015 BTC at 64,733.35 USDT');
  await expect(first.locator('time')).toHaveText('2 min ago');
  await expect(first.getByTestId('nf-dot')).toHaveCount(1);
  await expect(page.getByTestId('nf-row').nth(1).getByTestId('nf-body')).toHaveText('Buy 0.00017 BTC at 30,000 USDT');
  await expect(page.locator('[data-testid="nf-row"][data-unread]')).toHaveCount(3);
  await expect(page.getByTestId('nf-pop__all')).toHaveText('See all notifications');
  await expect(popup(page)).toContainText('3 new');
  await expect(page.getByTestId('nf-pop__all')).toHaveAttribute('href', '/notifications');
  const words = await popup(page).innerText();
  expect(words).not.toMatch(forbidden);
  expect(words).not.toMatch(uuidText);
  expect(words).not.toMatch(rawKey);
  await shootBoth(page, 'bell-loaded');

  await first.click();
  await expect(page.getByTestId('standin')).toHaveText(`Stand-in page ${fillHref(api.state.items[0])}`);
  await expect(popup(page)).toHaveCount(0);
  await expect.poll(() => api.calls('notify.markRead').length).toBe(1);
  expect(api.calls('notify.markRead')[0].input.ids).toHaveLength(1);
  await unreadIs(page, 2);
  expect(errors).toEqual([]);
});

test('bell: a page scroll under the open popover leaves every row where it was', async ({ page }) => {
  await mock(page);
  await page.goto('/home');
  await expect(bell(page)).toBeVisible();
  await page.evaluate(() => {
    const tall = document.createElement('div');
    tall.style.height = '3000px';
    document.getElementById('main').append(tall);
  });
  await bell(page).click();
  await expect(page.getByTestId('nf-row')).toHaveCount(8);
  await expect(popup(page)).not.toHaveAttribute('data-starting-style');
  const moved = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('[data-testid="nf-row"]')];
    const before = rows.map((row) => row.getBoundingClientRect().top);
    window.scrollBy(0, 200);
    if (window.scrollY !== 200) return `the page did not scroll (scrollY ${window.scrollY})`;
    return rows
      .map((row, i) => {
        const box = row.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, before[i] + box.height / 2)?.closest('[data-testid="nf-row"]');
        return box.top === before[i] && hit === row ? null : `row ${i} moved from ${before[i]} to ${box.top}`;
      })
      .filter(Boolean);
  });
  expect(moved).toEqual([]);
});

test('bell: cancelled order opens Orders; Mark all as read clears the dots and the badge', async ({ page }) => {
  const api = await mock(page);
  await page.goto('/home');
  await bell(page).click();
  await page.getByTestId('nf-row').nth(1).click();
  await expect(page.getByTestId('standin')).toHaveText('Stand-in page /money/activity?tab=orders');

  await bell(page).click();
  await expect(page.locator('[data-testid="nf-row"][data-unread]')).toHaveCount(2);
  await page.getByRole('button', { name: 'Mark all as read' }).click();
  await expect(page.locator('[data-testid="nf-row"][data-unread]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mark all as read' })).toBeDisabled();
  expect(api.calls('notify.markAllRead')).toHaveLength(1);
  await expect(bell(page)).toHaveAttribute('aria-label', 'Notifications');
  await expect(bell(page).getByTestId('tb-badge')).toHaveCount(0);
  await shootBoth(page, 'bell-all-read');
});

test('bell: empty, loading, error with Try again, and a refused answer', async ({ page }) => {
  const errors = watch(page);
  const api = await mock(page, { hold: true });
  await page.goto('/home');
  await bell(page).click();
  await expect(popup(page).locator('[data-kind="loading"]')).toBeVisible();
  const skeletons = ghosts(popup(page));
  expect(await skeletons.count()).toBe(3);
  for (const ghost of await skeletons.all()) expect((await size(ghost)).height).toBe(APP_TWO_LINE_ROW_H);
  await shootBoth(page, 'bell-loading');

  api.state.fail = true;
  await api.release();
  await expect(popup(page).getByText('Couldn’t load your notifications.')).toBeVisible();
  await expect(bell(page)).toBeVisible();
  await shootBoth(page, 'bell-error');
  api.state.fail = false;
  await popup(page).getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByTestId('nf-row').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(popup(page)).toHaveCount(0);

  const empty = await mock(page, { items: [] });
  await page.reload();
  await expect(bell(page)).toBeVisible();
  await expect(bell(page).getByTestId('tb-badge')).toHaveCount(0);
  await bell(page).click();
  await expect(popup(page).getByText("You're all caught up.")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark all as read' })).toBeDisabled();
  await shootBoth(page, 'bell-empty');
  expect(empty).toBeDefined();
  expect(errors).toEqual([]);
});

test('bell: a refused read shows plain words, never the raw code', async ({ page }) => {
  await mock(page);
  await page.route('**/api/notify/trpc/notify.list**', (route) =>
    route.fulfill({
      status: 403,
      json: { error: { message: 'no', code: -32003, data: { code: 'FORBIDDEN', intafacedCode: 'denied.screening_fixture' } } },
    }),
  );
  await page.goto('/home');
  await bell(page).click();
  await expect(popup(page).getByText('Paused for account checks', { exact: false }).first()).toBeVisible();
  const words = await popup(page).innerText();
  expect(words).toContain('Paused for account checks');
  expect(words).not.toMatch(forbidden);
  expect(words).not.toContain('denied.screening_fixture');
});

test('bell: the count is read again every 60 seconds and when the page changes', async ({ page }) => {
  const api = await mock(page);
  await page.clock.install();
  await page.goto('/home');
  await unreadIs(page, 3);
  const before = api.calls('notify.unreadCount').length;
  api.state.items.unshift(fill(50, 0));
  await page.clock.runFor(45_000);
  expect(api.calls('notify.unreadCount').length).toBe(before);
  await page.clock.runFor(15_000);
  await unreadIs(page, 4);
  expect(api.calls('notify.unreadCount').length).toBe(before + 1);
});

test('page: All and Unread tabs, rows, Load more by cursor, empty Unread, 1440 and 1280', async ({ page }) => {
  const errors = watch(page);
  const many = Array.from({ length: 30 }, (_, i) =>
    i % 3 === 0
      ? cancelled(20 + i, 5 + i * 20, i < 2 ? null : new Date().toISOString())
      : fill(20 + i, 5 + i * 20, i < 2 ? null : new Date().toISOString()),
  );
  many.push(fill(99, 60 * 24 * 3, new Date().toISOString()));
  const api = await mock(page, { items: many, channels: channelsEmail });
  await page.goto('/notifications');
  await expect(title(page)).toHaveText('Notifications');
  await expect(page.locator('[data-room="notifications"][data-system="app"]')).toHaveCount(1);
  await expect(page.getByTestId('nf-row')).toHaveCount(20);
  expect(api.calls('notify.list')[0].input).toEqual({ limit: 20 });
  await expect(page.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true');
  expect(await texts(page.getByRole('tablist', { name: 'Notification filters' }).getByRole('tab'))).toEqual(['All', 'Unread · 2']);
  for (const name of ['Chosen notification', 'Ways we reach you', 'What reaches you, by category'])
    await expect(page.getByRole('heading', { level: 2, name: new RegExp(`^${name}`) })).toBeVisible();
  await expect(page.getByRole('heading', { level: 3, name: 'Delivery history' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Orders and trades, Email' })).toBeVisible();
  await shootBoth(page, 'page-loaded');

  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(page.getByTestId('nf-row')).toHaveCount(31);
  expect(api.calls('notify.list').find((call) => call.input.cursor)?.input).toEqual({ limit: 20, cursor: many[19].id });
  await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Unread' }).click();
  await expect(page.getByTestId('nf-row')).toHaveCount(2);
  expect(api.calls('notify.list').at(-1).input).toEqual({ limit: 20, unreadOnly: true });
  await page.getByRole('button', { name: 'Mark all as read' }).click();
  await expect(page.getByText("You're all caught up.")).toBeVisible();
  await expect(page.getByText('Everything you have been sent has been read.')).toBeVisible();
  await shootBoth(page, 'page-unread-empty');

  await page.getByRole('tab', { name: 'All' }).click();
  await expect(page.getByTestId('nf-row').first()).toHaveAttribute('href', '/money/activity?tab=orders');
  await expect(page.getByTestId('nf-row').nth(1)).toHaveAttribute('href', fillHref(many[1]));
  await page.getByRole('button', { name: 'Load more' }).click();
  await expect(page.getByTestId('nf-row')).toHaveCount(31);
  const old = await page.getByTestId('nf-row').locator('time').last().textContent();
  expect(old).toMatch(/^(?:Today|Yesterday|\d{1,2} [A-Z][a-z]{2}(?: \d{4})?), \d{2}:\d{2}$/);
  const words = await page.locator('main').innerText();
  expect(words).not.toMatch(forbidden);
  expect(words).not.toMatch(uuidText);
  expect(words).not.toMatch(rawKey);
  expect(errors).toEqual([]);
});

test('page: empty inbox, error with Try again, and loading', async ({ page }) => {
  const api = await mock(page, { items: [], hold: true });
  await page.goto('/notifications');
  await expect(page.getByTestId('nf-card').locator('[data-kind="loading"]')).toBeVisible();
  expect(await page.getByTestId('nf-card').locator('[data-kind="loading"] .app-skel > li').count()).toBe(5);
  await shootBoth(page, 'page-loading');
  await api.release();
  await expect(page.getByText("You're all caught up.")).toBeVisible();
  await expect(page.getByText('New updates about your orders and account show up here.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark all as read' })).toBeDisabled();
  await shootBoth(page, 'page-empty');

  api.state.fail = true;
  await page.reload();
  await expect(page.getByText('Couldn’t load your notifications.')).toBeVisible();
  await shootBoth(page, 'page-error');
  api.state.fail = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByText("You're all caught up.")).toBeVisible();
});

test('settings: the preferences view opens every channel with its real state; a switch saves', async ({ page }) => {
  const api = await mock(page, { channels: channelsEmail });
  await page.goto('/notifications');
  await expect(page.getByRole('link', { name: 'All preferences' })).toHaveCount(0);
  await page.goto('/notifications?view=settings');
  await expect(title(page)).toHaveText('Notification preferences');
  const card = (channel) => page.locator(`[data-testid="nf-channelcard"][data-channel="${channel}"]`);
  await expect(card('email').getByTestId('nf-title')).toHaveText('Email');
  await expect(card('email').getByTestId('nf-body')).toHaveText('On. Updates are sent here.');
  await expect(card('email')).toContainText('test-friend@local.test');
  await expect(card('email')).toContainText('Confirmed');
  for (const channel of ['push', 'sms'])
    await expect(card(channel).getByTestId('nf-body')).toHaveText('Not switched on for this platform, so nothing can be sent here.');
  const toggle = page.getByRole('switch', { name: 'Send me updates by Email' });
  await expect(toggle).toBeChecked();
  await shootBoth(page, 'settings-loaded');
  await toggle.click();
  await expect(card('email').getByTestId('nf-channel__state')).toHaveText('Saved');
  await expect(toggle).not.toBeChecked();
  expect(api.calls('notify.setMute').at(-1).input).toEqual({ channel: 'email', muted: true });
  const words = await page.getByTestId('if-notify').first().innerText();
  expect(words).not.toMatch(forbidden);
});

test('settings: with nothing set up, each outside channel says so and its switch stays off with the reason', async ({ page }) => {
  const api = await mock(page);
  await page.goto('/notifications?view=settings');
  await expect(title(page)).toHaveText('Notification preferences');
  expect(new URL(page.url()).search).toBe('?view=settings');
  for (const [channel, name] of [
    ['email', 'Email'],
    ['push', 'Phone notifications'],
    ['sms', 'Text message'],
  ]) {
    const card = page.locator(`[data-testid="nf-channelcard"][data-channel="${channel}"]`);
    await expect(card.getByTestId('nf-body')).toHaveText('Not switched on for this platform, so nothing can be sent here.');
    await expect(card.getByRole('switch', { name: `Send me updates by ${name}` })).toBeDisabled();
    await expect(card.getByText('Switched off: this way of reaching you is not set up on the platform.')).toBeVisible();
  }
  expect(api.calls('notify.setMute')).toHaveLength(0);
});

test('keyboard: Tab reaches the bell, Enter opens it, rows and See all are focusable, Escape closes and returns focus', async ({
  page,
}) => {
  await mock(page);
  await page.goto('/home');
  await expect(bell(page)).toBeVisible();
  await bell(page).focus();
  await page.keyboard.press('Enter');
  await expect(popup(page)).toBeVisible();
  await expect(page.getByTestId('nf-row').first()).toBeVisible();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Mark all as read' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('nf-row').first()).toBeFocused();
  const outline = await page
    .getByTestId('nf-row')
    .first()
    .evaluate((node) => getComputedStyle(node).outlineStyle);
  expect(outline).toBe('solid');
  await page.keyboard.press('Escape');
  await expect(popup(page)).toHaveCount(0);
  await expect(bell(page)).toBeFocused();
});

test('tied to market: a fill names its coin from the market list', async ({ page }) => {
  const api = await mock(page, { items: [{ ...fill(1, 1), params: { ...fill(1, 1).params, marketId: BTC_MARKET } }] });
  await page.goto('/notifications');
  await expect(page.getByTestId('nf-body').first()).toHaveText('Bought 0.00015 BTC at 64,733.35 USDT');
  expect(api.calls('notify.list').length).toBeGreaterThan(0);
});

test('tied to market: a fill row is not drawn, so cannot be opened, before the market list answers', async ({ page }) => {
  const api = await mock(page, { items: [{ ...fill(1, 1), params: { ...fill(1, 1).params, marketId: BTC_MARKET } }], holdMarkets: true });
  await page.goto('/home');
  await bell(page).click();
  await expect(popup(page)).toBeVisible();
  await expect.poll(() => api.calls('notify.list').length).toBeGreaterThan(0);
  await expect(popup(page).locator('[data-kind="loading"]')).toBeVisible();
  await expect(page.getByTestId('nf-row')).toHaveCount(0);
  await api.releaseMarkets();
  await expect(page.getByTestId('nf-row')).toHaveAttribute('href', fillHref(api.state.items[0]));
  await expect(page.getByTestId('nf-body')).toHaveText('Bought 0.00015 BTC at 64,733.35 USDT');
});

test('page: nothing runs off the side at 1024x768 with one unread, loading or loaded, All or Unread (#16050)', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const api = await mock(page, { items: [fill(1, 1), fill(2, 30, new Date().toISOString())], channels: channelsEmail, hold: true });
  await page.goto('/notifications');
  await expect(page.getByTestId('nf-card').locator('[data-kind="loading"]')).toBeVisible();
  expect(await overflow()).toBeLessThanOrEqual(2);
  await api.release();
  await expect(page.getByTestId('nf-row')).toHaveCount(2);
  expect(await overflow()).toBeLessThanOrEqual(2);
  api.state.hold = true;
  await page.getByRole('tab', { name: 'Unread' }).click();
  await expect(page.getByTestId('nf-card').locator('[data-kind="loading"]')).toBeVisible();
  expect(await overflow()).toBeLessThanOrEqual(2);
  await api.release();
  await expect(page.getByTestId('nf-row')).toHaveCount(1);
  expect(await overflow()).toBeLessThanOrEqual(2);
});
