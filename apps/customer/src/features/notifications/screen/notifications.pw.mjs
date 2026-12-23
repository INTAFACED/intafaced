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
import { categoryPrefsEmail, channelsOff, deliveriesEmail, inbox, markets } from './notifications.fixtures.mjs';

const shots = process.env.NOTIFY_SHOTS ?? join(tmpdir(), 'intafaced-notify-shots');
mkdirSync(shots, { recursive: true });

const forbidden = /unavailable|not connected|restricted|fixture|lifecycle/i;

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

const bell = (page) => page.getByTestId('tb-bell');
const popup = (page) => page.getByTestId('nf-pop');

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
