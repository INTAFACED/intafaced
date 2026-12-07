// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Signed in, with the boot refresh answered; no call ever answers, so each room stays in its first state.
vi.mock('../features/session/session', async (original) => {
  const real = await original<typeof import('../features/session/session')>();
  const api = {
    query: () => new Promise(() => undefined),
    mutate: () => new Promise(() => undefined),
    call: () => new Promise(() => undefined),
    canWrite: () => false,
  };
  const value = () => ({
    session: { accessToken: 'TEST', userId: 'u-test' },
    userId: 'u-test',
    api,
    restoring: false,
    restoreFailed: false,
    retryRestore: () => undefined,
    commit: () => undefined,
    clear: () => undefined,
    logout: async () => ({ ok: true, data: { ok: true } }),
    retryLogout: async () => ({ ok: true, data: { ok: true } }),
    notice: null,
    subAccountWaiting: false,
    mode: 'Business',
    profiles: { list: [], business: null, select: () => undefined },
    enterSubAccount: async () => ({ ok: false }),
    leaveSubAccount: async () => ({ ok: false }),
  });
  return { ...real, useSession: () => value() as never, useApi: () => api as never };
});
// Each area's routes are a stub that names the path it was given: this test is about the wrapper a room is drawn in.
vi.mock('../shared/lazy-room', () => ({
  lazyRoom: () =>
    function StubRoutes({ path }: { path?: string }) {
      return <p data-testid="room">{path}</p>;
    },
}));

import { App } from './App';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function open(path: string) {
  history.replaceState(null, '', path);
  await act(async () => root.render(<App />));
  const room = host.querySelector('main [data-testid="room"]');
  expect(room?.textContent).toBe(path);
  return room!;
}

// Issue 13986: Business banking draws only the kit's parts and templates, so the look gate's kit check must find none
// of its rooms inside the older wrapper (`.legacy-room`, or `.if-business`), whose element styles would reach it.
describe('Business banking renders outside the older wrapper', () => {
  it.each([
    '/bank/business',
    '/bank/business/bill',
    '/bank/business/bills',
    '/bank/business/books',
    '/bank/business/cards',
    '/bank/business/contractor-join',
    '/bank/business/join',
    '/bank/business/loan',
    '/bank/business/payment',
    '/bank/business/payouts',
    '/bank/business/spend',
    '/bank/business/team',
    '/identbusiness',
  ])('%s', async (path) => {
    const room = await open(path);
    expect(room.closest('.legacy-room, .if-business')).toBeNull();
    expect(host.querySelector('main .legacy-room, main .if-business')).toBeNull();
  });

  it('a room not yet on the kit keeps the older wrapper', async () => {
    // The address approval page from the new-address email: a money room still on the older wrapper.
    const room = await open('/approveAddress');
    expect(room.closest('.legacy-room')).not.toBeNull();
  });
});

// Issue 13988: the trading tools (bots, copy, calendar, news, orders, risk, screener, staking, vaults, downloads, lead
// apply) and the Blueprint crew draw only the kit's parts and templates; the Bots room's sheet read old token names, and
// the news, calendar and order history rooms drew raw controls.
describe('the trading tools and the Blueprint crew render outside the older wrapper', () => {
  it.each([
    '/blueprint/crew',
    '/trade/bots',
    '/trade/bots/signals/publish',
    '/copy/lead/apply',
    '/trade/calendar',
    '/trade/copy',
    '/developers/downloads',
    '/trade/news',
    '/trade/orders',
    '/trade/orders?product=futures',
    '/trade/risk',
    '/trade/staking',
    '/trade/vaults',
  ])('%s', async (path) => {
    const room = await open(path);
    expect(room.closest('.legacy-room, .if-business')).toBeNull();
    expect(host.querySelector('main .legacy-room, main .if-business')).toBeNull();
  });

  it('a trade room not yet on the kit keeps the older wrapper', async () => {
    const room = await open('/otc/tradeInfo');
    expect(room.closest('.legacy-room')).not.toBeNull();
  });

  it("the Copy and Bots rooms' sheet reads no old token name", () => {
    const css = readFileSync(join(import.meta.dirname, '../screens/trade/copybots/copybots.css'), 'utf8');
    expect(css.match(/--if-(?:fg|line|r|text|leading|font|lime|panel|warn|error)[a-z0-9-]*/g) ?? []).toEqual([]);
  });

  it('the news, calendar and order history rooms draw no raw control', () => {
    for (const file of ['../features/trade/news/NewsRooms.tsx', '../features/trade/orders/OrderHistoryRoom.tsx']) {
      const source = readFileSync(join(import.meta.dirname, file), 'utf8');
      expect(source.match(/<(?:select|input|textarea|button)\b/g) ?? [], file).toEqual([]);
    }
  });
});

// Issue 13983: the Academy's home, its tabs, the progress page and the course-team inbox draw only the kit's parts and
// templates, so the look gate's kit check must find none of them inside the older wrapper.
// Issue 14327: the beta's rooms still in the older wrapper (agents, an agent of your own, mining, one order, market analytics).
describe("the beta's agent, mining, order and analytics rooms render outside the older wrapper", () => {
  it.each([
    '/agents',
    '/agents/agt_TEST',
    '/mining',
    '/trade/orders/TEST-1',
    '/trade/orders/TEST-1?product=futures',
    '/trade/analytics/BTC-USDT',
  ])('%s', async (path) => {
    const room = await open(path);
    expect(room.closest('.legacy-room, .if-business')).toBeNull();
    expect(host.querySelector('main .legacy-room, main .if-business')).toBeNull();
  });

  it('their rooms draw no raw control and no bare heading', () => {
    for (const file of [
      '../features/trade/market-analytics/MarketAnalyticsRoom.tsx',
      '../features/trade/orders/OrderDetailRoom.tsx',
      '../features/trade/orders/FuturesOrderDetail.tsx',
      '../features/more/agent-room/parts.tsx',
      '../features/more/AgentsReview.tsx',
      '../features/more/AgentTestRuns.tsx',
      '../features/more/AgentReviewer.tsx',
    ]) {
      const source = readFileSync(join(import.meta.dirname, file), 'utf8');
      expect(source.match(/<(?:select|input|textarea|button)[\s>]|<(?:h[1-4]|small)>/g) ?? [], file).toEqual([]);
    }
  });
});

describe('the Academy renders outside the older wrapper', () => {
  it.each([
    '/academy',
    '/academy/certificates',
    '/academy/learning',
    '/academy/programmes',
    '/academy/progress',
    '/academy/rooms',
    '/academy/rooms/messages',
    '/academy/videos',
  ])('%s', async (path) => {
    const room = await open(path);
    expect(room.closest('.legacy-room, .if-business')).toBeNull();
    expect(host.querySelector('main .legacy-room, main .if-business')).toBeNull();
  });

  it('an Academy address not yet on the kit keeps the older wrapper', async () => {
    const room = await open('/academy/learning/course/TEST/assignment/TEST');
    expect(room.closest('.legacy-room')).not.toBeNull();
  });
});

// Issue 13991: the Token, mining, launch, marketplace and prediction sections draw only the kit's parts and templates;
// the proposal form and the ballot that Token governance draws held raw selects and inputs.
describe('the Token, mining, launch, marketplace and prediction sections render outside the older wrapper', () => {
  it.each([
    '/launch/check',
    '/launch/mine',
    '/launch/new',
    '/launch/requirements',
    '/market/purchases',
    '/market/strategy',
    '/mining/rewards',
    '/mining/shares',
    '/mining/status',
    '/mining/workers',
    '/predict/positions',
    '/predict/settings',
    '/token/burn',
    '/token/economy',
    '/token/governance',
  ])('%s', async (path) => {
    const room = await open(path);
    expect(room.closest('.legacy-room, .if-business')).toBeNull();
    expect(host.querySelector('main .legacy-room, main .if-business')).toBeNull();
  });

  it('a More record not yet on the kit keeps the older wrapper', async () => {
    const room = await open('/mining/workers/w-1');
    expect(room.closest('.legacy-room')).not.toBeNull();
  });

  it("Token governance's proposal form and ballot draw no raw control", () => {
    for (const file of ['../features/more/GovernanceRoom.tsx', '../features/more/TokenVoting.tsx']) {
      const source = readFileSync(join(import.meta.dirname, file), 'utf8');
      expect(source.match(/<(?:select|input|textarea|button)\b/g) ?? [], file).toEqual([]);
    }
  });
});

// Issue 13989: person-to-person trading (the board, access, payment methods, offers, orders, the order conversation and
// the counterparty record) draws only the kit's parts and templates, so the look gate's kit check must find none of its
// rooms inside the older wrapper; Pay's own sheet reaches it through `.pay-p2p` instead.
describe('person-to-person trading renders outside the older wrapper', () => {
  // An address with an alias hands Pay's routes the alias (`/ctc` opens `/p2p`), so the stub names that one.
  it.each([
    ['/chat', '/chat'],
    ['/checkuser', '/checkuser'],
    ['/ctc', '/p2p'],
    ['/p2p', '/p2p'],
    ['/p2p/access', '/p2p/access'],
    ['/p2p/methods', '/p2p/methods'],
    ['/p2p/orders', '/uc/order'],
    ['/p2p/orders/TEST', '/uc/order?tradeId=TEST'],
    ['/uc/ad', '/uc/ad'],
    ['/uc/ad/create', '/uc/ad/create'],
    ['/uc/ad/update', '/uc/ad/update'],
    ['/uc/order', '/uc/order'],
  ])('%s', async (path, routed) => {
    history.replaceState(null, '', path);
    await act(async () => root.render(<App />));
    const room = host.querySelector('main [data-testid="room"]');
    expect(room?.textContent).toBe(routed);
    expect(room!.closest('.legacy-room, .if-business')).toBeNull();
    expect(host.querySelector('main .legacy-room, main .if-business')).toBeNull();
  });

  it("a merchant portal room keeps Pay's own frame, not the desk's", async () => {
    const room = await open('/pay/merchant');
    expect(room.closest('.pay-room')).not.toBeNull();
    expect(room.closest('.desk-room')).toBeNull();
  });
});

describe("Pay's sheet reaches person-to-person outside the wrapper", () => {
  it('every rule that names the wrapper names .pay-p2p beside it', () => {
    const css = readFileSync(join(import.meta.dirname, '../features/pay/pay.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const wrapper = css.match(/[^{}]*\.if-business[^{}]*\{/g) ?? [];
    expect(wrapper.length).toBeGreaterThan(0);
    for (const selector of wrapper) expect(selector).toContain(':is(.pay-room, .if-business, .pay-p2p)');
  });
});
