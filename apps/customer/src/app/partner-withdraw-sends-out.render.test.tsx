// @vitest-environment happy-dom
import { act, createElement, Suspense } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiClient } from '../shared/api';

/**
 * Money > Withdraw on the partner account, drawn from the app's own screen registry and driven over HTTP: the sheet
 * offers a network, an address and an amount, shows the partner's fee before anything is sent, and a confirmed send
 * hands the partner the address, amount, network and the fee the person read, under a fresh second factor. Only the
 * services' answers are written here (TEST figures); everything between the screen and the wire is the app's own code.
 */

const ADDRESS = '0x00000000000000000000000000000000000000b0';
const STEP_UP_TOKEN = 'TEST-step-up-token';

const ANSWERS: Record<string, unknown> = {
  '/api/v1/venue/status': {
    enabled: true,
    available: true,
    test: true,
    label: 'TEST',
    chainId: 421614,
    venue: { id: 'test-venue', displayName: 'TEST venue', proofLevel: 'simulator' },
    builder: null,
  },
  '/api/bank/trpc/partnerHolds': {
    held: true,
    label: 'TEST partner bank',
    reported: true,
    asOf: '2026-11-30T00:00:00Z',
    balances: [{ assetId: 'USDT', balance: '100', balanceAsOf: '2026-11-30T00:00:00Z', heldBack: '0', withdrawable: '100' }],
    holds: [],
    released: [],
  },
  '/api/bank/trpc/ramps.destinations.networks': [
    {
      assetId: 'USDT',
      precision: 6,
      networks: [
        { networkId: 'base', label: 'TEST Base' },
        { networkId: 'ethereum', label: 'TEST Ethereum' },
      ],
      defaultNetworkId: 'base',
    },
  ],
  '/api/bank/trpc/ramps.partnerSend.quote': {
    assetId: 'USDT',
    networkId: 'ethereum',
    networkLabel: 'TEST Ethereum',
    address: ADDRESS,
    amount: '25',
    fee: '1',
    total: '26',
    arrives: '25',
    withdrawable: '100',
    heldAt: 'TEST partner bank',
  },
  '/api/identity/trpc/auth.stepUp': { accessToken: STEP_UP_TOKEN, expiresAt: '2026-11-30T00:05:00Z', scopes: ['trade:withdraw'] },
  '/api/bank/trpc/ramps.partnerSend.start': {
    requestId: '11111111-1111-4111-8111-111111111111',
    moveId: 'TEST-move-1',
    status: 'sent',
    assetId: 'USDT',
    networkId: 'ethereum',
    address: ADDRESS,
    amount: '25',
    fee: '1',
    heldAt: 'TEST partner bank',
    sentAt: '2026-11-30T00:01:00Z',
  },
};

type Asked = { method: string; path: string; query: URLSearchParams; body: unknown; bearer: string | null };
const asked: Asked[] = [];

const wire: typeof fetch = async (url, init) => {
  const parsed = new URL(String(url), 'https://example.test');
  const headers = (init?.headers ?? {}) as Record<string, string>;
  asked.push({
    method: init?.method ?? 'GET',
    path: parsed.pathname,
    query: parsed.searchParams,
    body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
    bearer: headers.authorization ?? null,
  });
  const answer = ANSWERS[parsed.pathname];
  if (answer === undefined) return new Response(JSON.stringify({ code: 'test.not_answered' }), { status: 404 });
  return new Response(JSON.stringify(parsed.pathname.includes('/trpc/') ? { result: { data: answer } } : answer), { status: 200 });
};
const api = createApiClient({ fetch: wire, token: () => 'TEST-session-token' });

vi.mock('../features/session/session', async (original) => ({
  ...(await original<typeof import('../features/session/session')>()),
  useSession: () => ({ userId: 'u-test', api }),
}));

import { screens } from './screens';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  asked.length = 0;
});

async function until<T>(find: () => T | null | undefined, what: string): Promise<T> {
  return vi.waitFor(
    async () => {
      await act(async () => {});
      const found = find();
      if (!found) throw new Error(`never shown: ${what}`);
      return found;
    },
    { timeout: 10_000, interval: 25 },
  );
}

function control(scope: ParentNode, label: string): HTMLInputElement | HTMLSelectElement | null {
  for (const element of scope.querySelectorAll('label')) {
    const name = element.querySelector('span')?.textContent?.trim() ?? element.textContent?.trim();
    if (name !== label) continue;
    const id = element.getAttribute('for');
    const target = id ? scope.querySelector(`[id="${id}"]`) : element.querySelector('input, select');
    if (target instanceof HTMLInputElement || target instanceof HTMLSelectElement) return target;
  }
  return null;
}

function button(scope: ParentNode, words: string): HTMLButtonElement | null {
  return [...scope.querySelectorAll('button')].find((b) => b.textContent?.trim() === words) ?? null;
}

async function type(target: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = target instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(target, value);
    target.dispatchEvent(new Event(target instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

async function press(target: HTMLButtonElement) {
  await act(async () => {
    target.click();
  });
}

async function openWithdraw(): Promise<HTMLElement> {
  history.replaceState(null, '', '/money?withdraw=partner');
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const Money = screens.money;
  await act(async () => {
    root!.render(
      createElement(
        Suspense,
        { fallback: null },
        createElement(Money, { path: '/money', search: '?withdraw=partner', params: {} } as never),
      ),
    );
  });
  const sheet = await until(() => document.querySelector<HTMLElement>('[data-testid="partner-withdraw-sheet"]'), 'the Withdraw sheet');
  await until(() => sheet.querySelector('[data-testid="partner-holds"] [data-testid="partner-withdrawable"]'), 'what the partner holds');
  return sheet;
}

async function fill(sheet: HTMLElement) {
  const network = await until(() => control(sheet, 'Network'), 'a Network choice').catch(() => null);
  const address = control(sheet, 'Address');
  const amount = control(sheet, 'Amount');
  expect(network, 'Withdraw offers a network').toBeInstanceOf(HTMLSelectElement);
  expect(address, 'Withdraw offers an address').toBeInstanceOf(HTMLInputElement);
  expect(amount, 'Withdraw offers an amount').toBeInstanceOf(HTMLInputElement);
  await type(network!, 'ethereum');
  await type(address!, ADDRESS);
  await type(amount!, '25');
  const getFee = button(sheet, 'Get the fee');
  expect(getFee, 'Withdraw asks the fee before confirming').toBeInstanceOf(HTMLButtonElement);
  await press(getFee!);
  return { network: network as HTMLSelectElement };
}

describe('Money > Withdraw on the partner account sends to an outside address', () => {
  it('offers a network, an address and an amount, and shows the fee before anything is sent', { timeout: 60_000 }, async () => {
    const sheet = await openWithdraw();
    const { network } = await fill(sheet);
    expect([...network.options].map((o) => o.textContent)).toEqual(['TEST Base', 'TEST Ethereum']);

    const quote = await until(() => sheet.querySelector<HTMLElement>('[data-testid="partner-send-quote"]'), 'the fee');
    expect(quote.querySelector('[data-cell="network"]')?.textContent).toBe('TEST Ethereum');
    expect(quote.querySelector('[data-cell="address"]')?.textContent?.trim()).toBe(ADDRESS);
    expect(quote.querySelector('[data-cell="fee"]')?.textContent).toMatch(/\b1\b/);
    expect(quote.querySelector('[data-cell="total"]')?.textContent).toMatch(/\b26\b/);
    const ask = asked.find((a) => a.path === '/api/bank/trpc/ramps.partnerSend.quote');
    expect(JSON.parse(ask?.query.get('input') ?? 'null')).toEqual({
      assetId: 'USDT',
      networkId: 'ethereum',
      address: ADDRESS,
      amount: '25',
    });
    expect(asked.filter((a) => a.method !== 'GET')).toEqual([]);
  });

  it('sends to that address with the fee the person read, only after a fresh second factor', { timeout: 60_000 }, async () => {
    const sheet = await openWithdraw();
    await fill(sheet);
    await press(await until(() => button(sheet, 'Withdraw 25 USDT'), 'Withdraw 25 USDT'));
    expect(asked.filter((a) => a.path === '/api/bank/trpc/ramps.partnerSend.start')).toEqual([]);

    const code = await until(() => document.querySelector<HTMLInputElement>('input[name="withdraw-stepup-code"]'), 'Confirm it is you');
    await type(code, '123456');
    await act(async () => {
      code.form!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });

    const done = await until(() => sheet.querySelector<HTMLElement>('[data-testid="partner-send-done"]'), 'the send confirmed');
    expect(done.textContent).toContain('Sent by TEST partner bank');
    expect(done.textContent).toContain(ADDRESS);
    expect(done.querySelector('a')?.getAttribute('href')).toBe('/money/activity');
    const sends = asked.filter((a) => a.path === '/api/bank/trpc/ramps.partnerSend.start');
    expect(sends).toHaveLength(1);
    expect(sends[0]!.method).toBe('POST');
    expect(sends[0]!.bearer).toBe(`Bearer ${STEP_UP_TOKEN}`);
    expect(sends[0]!.body).toMatchObject({ assetId: 'USDT', networkId: 'ethereum', address: ADDRESS, amount: '25', fee: '1' });
    expect((sends[0]!.body as { requestId: string }).requestId).toMatch(/^[0-9a-f-]{36}$/);
  });
});
