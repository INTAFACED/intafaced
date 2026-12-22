// @vitest-environment happy-dom
import { act, useState as useStateHook } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient, type ApiClient } from '../../../../shared/api';
import type { VenueMarket } from '../../venue-api';
import { currentPreferences, savePreferences } from '../../../../shared/preferences';
import { clockTime } from '../../../../shared/time';
import type { PriceAlert } from '../../../notifications';
import { DeskAlerts, preloadAlertsPanel, type AlertDialogState } from './DeskAlerts';
import { stepPrice } from './price-step';
import { TestSessionProvider } from '../../../session';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

await preloadAlertsPanel();

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const USER = 'user-1';
const ID = '11111111-1111-4111-8111-111111111111';
const session: { api: ApiClient | null; userId: string | null } = { api: null, userId: USER };

const BTC: VenueMarket = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['market', 'limit'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 100000,
  tickSize: '0.1',
  lotSize: '0.01',
  makerFeeBps: { known: true, value: '1' },
  takerFeeBps: { known: true, value: '3' },
  listedBy: { known: true, value: { kind: 'venue', name: 'TEST Venue' } },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: true, value: '24/7' },
  feed: { known: false },
  session: { known: false },
  contractSize: { known: true, value: '1' },
  mark: { known: true, value: '60000' },
  funding: { known: false },
};

const ETH: VenueMarket = { ...BTC, symbol: 'ETH-PERP', baseAsset: 'ETH', tickSize: '0.01', mark: { known: true, value: '3000' } };
const PURR: VenueMarket = {
  ...BTC,
  symbol: 'PURR-USDC',
  kind: 'spot',
  baseAsset: 'PURR',
  tickSize: '0.0001',
  mark: { known: true, value: '0.2' },
};

const row = (patch: Partial<PriceAlert> = {}): PriceAlert => ({
  id: ID,
  userId: USER,
  marketId: 'BTC-PERP',
  market: { kind: 'venue', symbol: 'BTC-PERP' },
  kind: 'price',
  direction: 'above',
  targetPrice: '65000.5',
  status: 'active',
  firedAt: null,
  createdAt: '2026-12-01T08:00:00.000Z',
  condition: 'greater_than',
  name: null,
  message: null,
  expiresAt: null,
  updatedAt: '2026-12-01T08:00:00.000Z',
  extras: [],
  frequency: 'once',
  source: 'mark',
  fireCount: 0,
  stopReason: null,
  lastFiredAt: null,
  channels: null,
  webhookUrl: null,
  ...patch,
});
const LIMITS = { expiryDays: 30, textLength: 200, frequencies: ['once', 'every_crossing'] };
const QUOTA = { kind: 'price', used: 1, max: 20, burst: null, maxConditions: null, limits: LIMITS };
const LIVE = { markSource: 'live', canFire: true, code: null };

type Call = { path: string; body: unknown };
let calls: Call[];
let answers: Record<string, () => Response>;
const trpc = (data: unknown) => new Response(JSON.stringify({ result: { data } }), { status: 200 });
const refusal = (status: number, code: string) =>
  new Response(JSON.stringify({ error: { message: code, code: -32600, data: { code } } }), { status });

function fakeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = decodeURIComponent(String(input));
  const path = Object.keys(answers).find((name) => url.includes(`/${name}`) || url.includes(`.${name.split('.')[1]}`));
  calls.push({ path: path ?? url, body: init?.body ? JSON.parse(String(init.body)) : null });
  if (!path) throw new Error(`unexpected call ${url}`);
  return Promise.resolve(answers[path]!());
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  calls = [];
  answers = {
    'notify.alerts': () => trpc({ items: [], evaluation: LIVE }),
    'notify.alertTriggers': () => trpc({ retentionDays: 7, items: [] }),
    'notify.alertQuota': () => trpc(QUOTA),
    'notify.channels': () => trpc([{ channel: 'email', configured: true, available: true, reason: null, requires: [], socket: null }]),
    'notify.mutePrefs': () => trpc([{ channel: 'email', muted: false }]),
    'notify.targets': () => trpc([]),
    'notify.categoryPrefs': () => trpc([]),
  };
  session.api = createApiClient({ fetch: fakeFetch, token: () => 'tok' });
  session.userId = USER;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function Desk({ panel: open = true, start = null }: { panel?: boolean; start?: AlertDialogState | null }) {
  const [dialog, setDialog] = useStateHook<AlertDialogState | null>(start);
  const [panel, setPanel] = useStateHook(open);
  return (
    <DeskAlerts
      market={BTC}
      perps={[BTC, ETH]}
      listing={[BTC, ETH, PURR]}
      venue="TEST Venue"
      panel={panel}
      closePanel={() => setPanel(false)}
      dialog={dialog}
      setDialog={setDialog}
    />
  );
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await act(async () => await Promise.resolve());
};
const q = <T extends Element = HTMLElement>(sel: string) => host.querySelector<T>(sel);
const byText = (text: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === text);
const byLabel = (label: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const field = (label: string) => {
  const l = [...host.querySelectorAll('label')].find((x) => x.textContent?.trim() === label)!;
  return (l.htmlFor ? host.querySelector(`#${CSS.escape(l.htmlFor)}`) : l.querySelector('input, select')) as HTMLInputElement;
};
function type(input: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  act(() => {
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}
const choice = (label: string) =>
  [...host.querySelectorAll<HTMLSelectElement>('[data-testid="perps-alert-dialog"] select')].find(
    (one) => one.previousElementSibling?.textContent === label,
  )!;
const trigger = () => choice('Trigger');
const marketKey = () => q<HTMLButtonElement>('[data-testid="perps-alert-market"]')!;
const shownMarket = () => marketKey().textContent;
const search = () => q('[data-testid="perps-market-search"]');
function chooseMarket(typed: string, symbol: string) {
  act(() => marketKey().click());
  type(search()!.querySelector('input')!, typed);
  act(() => byLabel(`Choose ${symbol}`)!.click());
}
const states = () => [...host.querySelectorAll('[data-testid="perps-alert-state"]')].map((one) => one.textContent);
const posted = (path: string) => calls.filter((c) => c.path === path).map((c) => c.body);

describe('the perp desk alerts panel', () => {
  it('shows its empty state, and Add alert creates one on the venue market through notify.createAlert', async () => {
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk />
        </TestSessionProvider>,
      ),
    );
    await settle();
    expect(q('[data-testid="perps-alerts"]')?.textContent).toContain('Pick a price on any market');
    act(() => byText('Add alert')!.click());
    const dialog = q('[data-testid="perps-alert-dialog"]')!;
    expect(dialog.getAttribute('aria-label')).toBe('Add price alert');
    expect(shownMarket()).toBe('BTC-PERP');
    expect(field('Target price').value).toBe('60000');
    expect(dialog.textContent).toContain('Mark: 60,000');
    type(trigger(), 'less_than');
    type(field('Target price'), '59000.5');
    act(() => byLabel('Increase target price')!.click());
    expect(field('Target price').value).toBe('59000.6');

    answers['notify.createAlert'] = () =>
      trpc({ alert: row({ direction: 'below', condition: 'less_than', targetPrice: '59000.6' }), evaluation: LIVE });
    answers['notify.alerts'] = () =>
      trpc({ items: [row({ direction: 'below', condition: 'less_than', targetPrice: '59000.6' })], evaluation: LIVE });
    act(() => byText('Save alert')!.click());
    await settle();
    expect(posted('notify.createAlert')).toEqual([
      { kind: 'price', market: { kind: 'venue', symbol: 'BTC-PERP' }, direction: 'below', targetPrice: '59000.6', condition: 'less_than' },
    ]);
    expect(q('[data-testid="perps-alert-dialog"]')).toBeNull();
    expect(q('[data-testid="perps-alerts"] [role="status"]')?.textContent).toBe('Alert saved.');
    const rows = host.querySelectorAll('[data-testid="perps-alert-row"]');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.textContent).toContain('BTC-PERP');
    expect(rows[0]!.textContent).toContain('At or below 59,000.6');
  });

  it('edits an alert through notify.updateAlert, keeping its market', async () => {
    answers['notify.alerts'] = () => trpc({ items: [row()], evaluation: LIVE });
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk />
        </TestSessionProvider>,
      ),
    );
    await settle();
    act(() => byLabel('Edit the alert on BTC-PERP at 65,000.5')!.click());
    expect(q('[data-testid="perps-alert-dialog"]')!.getAttribute('aria-label')).toBe('Edit price alert');
    expect(field('Market').readOnly).toBe(true);
    expect(field('Target price').value).toBe('65000.5');
    expect(trigger().value).toBe('greater_than');
    type(field('Target price'), '66000');
    type(trigger(), 'crossing_up');
    answers['notify.updateAlert'] = () => trpc({ alert: row({ targetPrice: '66000', condition: 'crossing_up' }) });
    act(() => byText('Save alert')!.click());
    await settle();
    expect(posted('notify.updateAlert')).toEqual([{ id: ID, targetPrice: '66000', condition: 'crossing_up' }]);
    expect(q('[data-testid="perps-alert-dialog"]')).toBeNull();
    expect(posted('notify.alerts').length).toBe(2);
  });

  // Catches: an alert on one of INTAFACED's own markets shown by its raw id, with a mark nothing reads. Every other case here watches a venue market, whose id is its name.
  it('names the INTAFACED market of an alert saved before the desk change, with its mark, and says so when either is unreadable (#16339)', async () => {
    const [PRICED, DARK, GONE] = ['5', '7', '9'].map(
      (n) => `${n.repeat(8)}-${n.repeat(4)}-4${n.repeat(3)}-8${n.repeat(3)}-${n.repeat(12)}`,
    ) as [string, string, string];
    const on = (marketId: string, targetPrice: string) => row({ id: marketId, marketId, market: { kind: 'ours', marketId }, targetPrice });
    const rest = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
    const listed = (id: string, base: string) => ({ id, base, quote: 'USDC', symbol: `${base}/USDC`, precision: { price: '0.01' } });
    answers['notify.alerts'] = () => trpc({ items: [on(PRICED, '6500'), on(DARK, '90'), on(GONE, '7')], evaluation: LIVE });
    const firedAt = '2026-12-02T09:30:00.000Z';
    const fired = { alertId: ID, seq: 1, marketId: PRICED, condition: 'greater_than', targetPrice: '6400', markPrice: '6401', firedAt };
    answers['notify.alertTriggers'] = () =>
      trpc({ retentionDays: 7, items: [{ ...fired, notificationId: null, deliveries: [], webhook: null }] });
    answers['v1/markets'] = () => rest([listed(PRICED, 'BTC'), listed(DARK, 'ETH')]);
    const nulls = 'high low bidVolume askVolume vwap close previousClose change percentage average baseVolume quoteVolume'.split(' ');
    const at = { timestamp: TEST_NOW_MS, datetime: new Date(TEST_NOW_MS).toISOString() };
    const ticker = { symbol: 'BTC/USDC', ...at, bid: '6000.1', ask: '6000.2', last: '6100', open: '5900' };
    answers['v1/ticker/BTC/USDC'] = () => rest({ ...Object.fromEntries(nulls.map((name) => [name, null])), ...ticker });
    answers['v1/ticker/ETH/USDC'] = () => rest({ code: 'ExchangeNotAvailable', message: 'down' }, 503);
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk />
        </TestSessionProvider>,
      ),
    );
    await settle();
    expect(q('[data-testid="perps-alert-fired"]')!.textContent).toContain('BTC/USDC on INTAFACED');
    act(() => byText('Manage')!.click());
    await settle();
    const rules = [...host.querySelectorAll('[data-testid="perps-alert-row"]')].map((one) => [
      one.querySelector('.pda-row-market')!.firstChild!.textContent,
      one.querySelector('.pda-row-rule')!.firstElementChild!.textContent,
      one.querySelector('[data-testid="perps-alert-unpriced"]')?.textContent ?? null,
    ]);
    expect(rules).toEqual([
      ['BTC/USDC on INTAFACED', 'At or above 6,500, by the mark price', null],
      ['ETH/USDC on INTAFACED', 'At or above 90, by the mark price', 'Its price can’t be read, so this can’t fire now.'],
      ['Market no longer listed', 'At or above 7, by the mark price', null],
    ]);
    act(() => byLabel('Edit the alert on BTC/USDC on INTAFACED at 6,500')!.click());
    await settle();
    expect(field('Market').value).toBe('BTC/USDC on INTAFACED');
    act(() => byText('Mark: 6,000.15')!.click());
    expect(field('Target price').value).toBe('6000.15');
  });

  it('deletes an alert through notify.deleteAlert and reads the list again', async () => {
    answers['notify.alerts'] = () => trpc({ items: [row()], evaluation: LIVE });
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk />
        </TestSessionProvider>,
      ),
    );
    await settle();
    answers['notify.deleteAlert'] = () => trpc({ deleted: true });
    answers['notify.alerts'] = () => trpc({ items: [], evaluation: LIVE });
    act(() => byLabel('Delete the alert on BTC-PERP at 65,000.5')!.click());
    await settle();
    expect(posted('notify.deleteAlert')).toEqual([{ id: ID }]);
    expect(host.querySelectorAll('[data-testid="perps-alert-row"]')).toHaveLength(0);
    expect(q('[data-testid="perps-alerts"] [role="status"]')?.textContent).toBe('Alert deleted.');
  });

  it('names a market the venue no longer lists, and sends nothing for a price that is not one', async () => {
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk panel={false} start={{ mode: 'create' }} />
        </TestSessionProvider>,
      ),
    );
    await settle();
    type(field('Target price'), '0');
    act(() => byText('Save alert')!.click());
    await settle();
    expect(host.textContent).toContain('Enter a price above zero');
    expect(posted('notify.createAlert')).toEqual([]);
    type(field('Target price'), '70000');
    expect(host.textContent).not.toContain('Enter a price above zero');
    expect(field('Target price').getAttribute('aria-invalid')).not.toBe('true');

    answers['notify.createAlert'] = () => refusal(400, 'alert.venue_market_unlisted');
    act(() => byText('Save alert')!.click());
    await settle();
    expect(posted('notify.createAlert')).toEqual([
      { kind: 'price', market: { kind: 'venue', symbol: 'BTC-PERP' }, direction: 'above', targetPrice: '70000', condition: 'greater_than' },
    ]);
    expect(q('[data-testid="perps-alert-dialog"] [role="alert"]')?.textContent).toBe('BTC-PERP is not a market the venue lists.');
  });

  it('the market is a key that opens the desk’s market search over every market the venue lists, and a press on the mark puts it in the target (#12735, #13289)', async () => {
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk panel={false} start={{ mode: 'create' }} />
        </TestSessionProvider>,
      ),
    );
    await settle();
    expect(marketKey().getAttribute('aria-label')).toBe('Market: BTC-PERP. Search markets');
    expect(marketKey().querySelector('svg')).not.toBeNull();
    expect(search()).toBeNull();
    act(() => marketKey().click());
    expect([...search()!.querySelectorAll('li[data-symbol]')].map((li) => li.getAttribute('data-symbol')).sort()).toEqual([
      'BTC-PERP',
      'ETH-PERP',
      'PURR-USDC',
    ]);
    expect([...search()!.querySelectorAll('[aria-label="Filter markets"] button')].map((b) => b.textContent)).toEqual([
      'All',
      'Perps',
      'Spot',
    ]);
    expect(search()!.querySelector('a')).toBeNull();
    act(() => byLabel('Choose ETH-PERP')!.click());
    expect(search()).toBeNull();
    expect(shownMarket()).toBe('ETH-PERP');
    expect(document.activeElement).toBe(marketKey());
    expect(q('[data-testid="perps-alert-dialog"]')).not.toBeNull();
    type(field('Target price'), '3100');
    act(() => byText('Mark: 3,000')!.click());
    expect(field('Target price').value).toBe('3000');
    chooseMarket('btc', 'BTC-PERP');
    expect(field('Target price').value).toBe('60000');
  });

  it('Escape closes the market search alone, and a press inside it closes neither the dialog nor the panel (#13289)', async () => {
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk />
        </TestSessionProvider>,
      ),
    );
    await settle();
    act(() => byText('Add alert')!.click());
    act(() => marketKey().click());
    const input = search()!.querySelector('input')!;
    act(() => input.focus());
    act(() => void input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    await settle();
    expect(search()).toBeNull();
    expect(q('[data-testid="perps-alert-dialog"]')).not.toBeNull();
    expect(q('[data-testid="perps-alerts"]')).not.toBeNull();
    expect(shownMarket()).toBe('BTC-PERP');
    act(() => marketKey().click());
    act(() => void search()!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true })));
    expect(q('[data-testid="perps-alert-dialog"]')).not.toBeNull();
    expect(q('[data-testid="perps-alerts"]')).not.toBeNull();
  });

  it('a spot pair typed in the market search is chosen, and the alert is made on that pair; one the venue no longer lists is refused with today’s words (#13289)', async () => {
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk panel={false} start={{ mode: 'create' }} />
        </TestSessionProvider>,
      ),
    );
    await settle();
    act(() => marketKey().click());
    type(search()!.querySelector('input')!, 'pur');
    expect([...search()!.querySelectorAll('section[aria-label="Results"] li')].map((li) => li.getAttribute('data-symbol'))).toEqual([
      'PURR-USDC',
    ]);
    act(() => byLabel('Choose PURR-USDC')!.click());
    expect(shownMarket()).toBe('PURR-USDC');
    expect(field('Target price').value).toBe('0.2');
    expect(q('[data-testid="perps-alert-dialog"]')!.textContent).toContain('Mark: 0.2');
    act(() => byLabel('Increase target price')!.click());
    expect(field('Target price').value).toBe('0.2001');

    answers['notify.createAlert'] = () => refusal(400, 'alert.venue_market_unlisted');
    act(() => byText('Save alert')!.click());
    await settle();
    expect(q('[data-testid="perps-alert-dialog"] [role="alert"]')?.textContent).toBe('PURR-USDC is not a market the venue lists.');

    const made = row({ marketId: 'PURR-USDC', market: { kind: 'venue', symbol: 'PURR-USDC' }, targetPrice: '0.2001' });
    answers['notify.createAlert'] = () => trpc({ alert: made, evaluation: LIVE });
    answers['notify.alerts'] = () => trpc({ items: [made], evaluation: LIVE });
    act(() => byText('Save alert')!.click());
    await settle();
    const sent = {
      kind: 'price',
      market: { kind: 'venue', symbol: 'PURR-USDC' },
      direction: 'above',
      targetPrice: '0.2001',
      condition: 'greater_than',
    };
    expect(posted('notify.createAlert')).toEqual([sent, sent]);
    expect(q('[data-testid="perps-alert-dialog"]')).toBeNull();
  });

  it("opened from a chart on another market, the dialog names that chart's market, its mark and its tick (#12312)", async () => {
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk panel={false} start={{ mode: 'create', symbol: 'ETH-PERP' }} />
        </TestSessionProvider>,
      ),
    );
    await settle();
    expect(shownMarket()).toBe('ETH-PERP');
    expect(field('Target price').value).toBe('3000');
    expect(q('[data-testid="perps-alert-dialog"]')!.textContent).toContain('Mark: 3,000');
    act(() => byLabel('Increase target price')!.click());
    expect(field('Target price').value).toBe('3000.01');
  });

  it("opened from the bell on the chart's last price, the target is that price, not the mark, and nothing is sent until Save (#12903)", async () => {
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk panel={false} start={{ mode: 'create', symbol: 'ETH-PERP', price: '3012.5' }} />
        </TestSessionProvider>,
      ),
    );
    await settle();
    expect(shownMarket()).toBe('ETH-PERP');
    expect(field('Target price').value).toBe('3012.5');
    expect(q('[data-testid="perps-alert-dialog"]')!.textContent).toContain('Mark: 3,000');
    expect(posted('notify.createAlert')).toEqual([]);
  });

  it('picking another market shows its mark, puts an untouched target at it, and steps by its tick (#12086)', async () => {
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk panel={false} start={{ mode: 'create' }} />
        </TestSessionProvider>,
      ),
    );
    await settle();
    expect(field('Target price').value).toBe('60000');
    chooseMarket('eth', 'ETH-PERP');
    expect(field('Target price').value).toBe('3000');
    expect(q('[data-testid="perps-alert-dialog"]')!.textContent).toContain('Mark: 3,000');
    act(() => byLabel('Increase target price')!.click());
    expect(field('Target price').value).toBe('3000.01');
    chooseMarket('btc', 'BTC-PERP');
    expect(field('Target price').value).toBe('3000.01');
    expect(q('[data-testid="perps-alert-dialog"]')!.textContent).toContain('Mark: 60,000');
  });

  it('closing the editor with Escape gives the keyboard back to the hub, so the next Escape closes the hub (#12088)', async () => {
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk />
        </TestSessionProvider>,
      ),
    );
    await settle();
    const add = byText('Add alert')!;
    act(() => {
      add.focus();
      add.click();
    });
    const dialog = q('[data-testid="perps-alert-dialog"]')!;
    expect(document.activeElement).toBe(dialog);
    const escape = () =>
      act(() => {
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
    escape();
    expect(q('[data-testid="perps-alert-dialog"]')).toBeNull();
    expect(q('[data-testid="perps-alerts"]')!.contains(document.activeElement)).toBe(true);
    escape();
    expect(q('[data-testid="perps-alerts"]')).toBeNull();
  });

  it('Escape closes the panel after a delete took the focused key away (#12731)', async () => {
    answers['notify.alerts'] = () => trpc({ items: [row()], evaluation: LIVE });
    answers['notify.deleteAlert'] = () => trpc({ deleted: true });
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk />
        </TestSessionProvider>,
      ),
    );
    await settle();
    const remove = host.querySelector<HTMLButtonElement>('[data-testid="perps-alert-row"] button[aria-label^="Delete"]')!;
    answers['notify.alerts'] = () => trpc({ items: [], evaluation: LIVE });
    act(() => {
      remove.focus();
      remove.click();
    });
    await settle();
    expect(q('[data-testid="perps-alert-row"]')).toBeNull();
    act(() => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    expect(q('[data-testid="perps-alerts"]')).toBeNull();
  });

  // Catches: an alert that disappears once it fires, so the trader can't see when or turn it on again.
  it('a fired alert shows in Activity with its price and time, stays in Manage as fired, and is there after a reload (#12735, #16338)', async () => {
    const firedAt = '2026-12-12T09:30:00.000Z';
    const fired = row({ status: 'fired', firedAt });
    const open = row({ id: '22222222-2222-4222-8222-222222222222', targetPrice: '70000' });
    const firedRows = () => [...host.querySelectorAll('[data-testid="perps-alert-fired"]')].map((one) => one.textContent);
    answers['notify.alerts'] = () => trpc({ items: [row(), open], evaluation: LIVE });
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk />
        </TestSessionProvider>,
      ),
    );
    await settle();
    expect(host.querySelectorAll('[data-testid="perps-alert-row"]')).toHaveLength(2);
    act(() => byText('Activity')!.click());
    expect(q('[data-testid="perps-alerts"]')!.textContent).toContain('None of your alerts has fired in the last 7 days.');

    answers['notify.alerts'] = () => trpc({ items: [fired, open], evaluation: LIVE });
    answers['notify.deleteAlert'] = () => trpc({ deleted: false });
    act(() => byText('Manage')!.click());
    act(() => byLabel('Delete the alert on BTC-PERP at 65,000.5')!.click());
    await settle();
    expect(states()).toEqual(['On', 'Fired']);
    act(() => byText('Activity')!.click());
    const said = (mark: string) => `BTC-PERPAt or above 65,000.5 (${mark})${clockTime(Date.parse(firedAt), 'device')}`;
    expect(firedRows()).toEqual([said('price not known')]);

    act(() => root.unmount());
    answers['notify.alertTriggers'] = () =>
      trpc({
        retentionDays: 7,
        items: [
          {
            alertId: ID,
            seq: 1,
            marketId: 'BTC-PERP',
            condition: 'greater_than',
            targetPrice: '65000.5',
            markPrice: '65001',
            firedAt,
            notificationId: null,
            deliveries: [],
            webhook: null,
          },
        ],
      });
    root = createRoot(host);
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk />
        </TestSessionProvider>,
      ),
    );
    await settle();
    expect(firedRows()).toEqual([said('price 65,001')]);
    expect(q('time')!.getAttribute('datetime')).toBe(firedAt);
  });

  it('groups fired alerts under a heading for each day in the person’s zone, newest day first, each row its market, rule, price and time (#13289)', async () => {
    const year = new Date(TEST_NOW_MS).getUTCFullYear();
    const at = (day: string, time: string) => `${year}-${day}T${time}:00.000Z`;
    const trig = (seq: number, symbol: string, firedAt: string, targetPrice: string) => ({
      alertId: `${seq}`.padStart(8, '0') + '-1111-4111-8111-111111111111',
      seq: 1,
      marketId: symbol,
      condition: 'greater_than',
      targetPrice,
      markPrice: targetPrice,
      source: 'mark',
      firedAt,
      notificationId: null,
      deliveries: [],
      webhook: null,
    });
    const older = [trig(1, 'ETH-PERP', at('11-30', '08:15'), '3000'), trig(2, 'BTC-PERP', at('11-30', '10:40'), '61000')];
    const newer = [trig(3, 'PURR-USDC', at('12-02', '12:05'), '0.21')];
    answers['notify.alertTriggers'] = () => trpc({ retentionDays: 7, items: [...older, ...newer] });
    act(() => void savePreferences({ timeZone: 'UTC', timeZoneChosen: true }));
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk />
        </TestSessionProvider>,
      ),
    );
    await settle();
    const days = [...host.querySelectorAll('[data-testid="perps-alert-day"]')];
    expect(days.map((day) => day.querySelector('h3')?.textContent)).toEqual(['2 December', '30 November']);
    expect(days.map((day) => day.getAttribute('aria-label'))).toEqual(['2 December', '30 November']);
    const rowsOf = (day: Element) => [...day.querySelectorAll('[data-testid="perps-alert-fired"]')].map((li) => li.textContent);
    expect(rowsOf(days[0]!)).toEqual(['PURR-USDCAt or above 0.21 (mark 0.21)12:05 UTC']);
    expect(rowsOf(days[1]!)).toEqual([
      'BTC-PERPAt or above 61,000 (mark 61,000)10:40 UTC',
      'ETH-PERPAt or above 3,000 (mark 3,000)08:15 UTC',
    ]);
    act(() => void savePreferences({ timeZone: 'device', timeZoneChosen: false }));
  });

  // Catches: an alert that fired before the log's window coming back as a row with no price under "Kept for 7 days", or
  // the day count fixed in the words instead of read from the service. Both are values, so types and the schema pass,
  // and no other Activity test lists an alert older than the window, or a window other than 7 days.
  it('each Activity row shows the price it fired at, as the inbox notice does, and the panel says how many days it keeps (#16341)', async () => {
    const recent = '2026-12-12T09:30:00.000Z';
    const old = row({
      id: '22222222-2222-4222-8222-222222222222',
      status: 'fired',
      firedAt: '2026-12-05T23:59:59.000Z',
      targetPrice: '50000',
    });
    let days = 7;
    answers['notify.alerts'] = () => trpc({ items: [row({ status: 'fired', firedAt: recent }), old], evaluation: LIVE });
    answers['notify.alertTriggers'] = () =>
      trpc({
        retentionDays: days,
        items: [
          {
            alertId: ID,
            seq: 1,
            marketId: 'BTC-PERP',
            condition: 'greater_than',
            targetPrice: '65000.5',
            markPrice: '65017.25',
            source: 'mark',
            firedAt: recent,
            notificationId: null,
            deliveries: [],
            webhook: null,
          },
        ],
      });
    const show = async () => {
      act(() =>
        root.render(
          <TestSessionProvider value={session}>
            <Desk />
          </TestSessionProvider>,
        ),
      );
      await settle();
    };
    await show();
    const rules = () => [...host.querySelectorAll('[data-testid="perps-alert-fired"] .pda-row-rule')].map((one) => one.textContent);
    expect(rules()).toEqual(['At or above 65,000.5 (mark 65,017.25)']);
    expect(q('[data-testid="perps-alerts-kept"]')?.textContent).toBe('Kept for 7 days.');

    act(() => root.unmount());
    root = createRoot(host);
    days = 1;
    await show();
    expect(q('[data-testid="perps-alerts-kept"]')?.textContent).toBe('Kept for 1 day.');
  });

  it('Right, Left, Home and End move between Activity and Manage, and only the chosen tab is a Tab stop', async () => {
    answers['notify.alerts'] = () => trpc({ items: [row()], evaluation: LIVE });
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk />
        </TestSessionProvider>,
      ),
    );
    await settle();
    const tabs = () => [...host.querySelectorAll<HTMLElement>('[role="tablist"] [role="tab"]')];
    const press = (key: string, held: KeyboardEventInit = {}) =>
      act(
        () => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...held })),
      );
    const chosen = () => {
      const at = tabs().findIndex((tab) => tab === document.activeElement);
      expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual(tabs().map((_, i) => String(i === at)));
      expect(tabs().map((tab) => tab.tabIndex)).toEqual(tabs().map((_, i) => (i === at ? 0 : -1)));
      return tabs()[at]?.textContent;
    };
    act(() => tabs()[1]!.focus());
    expect(chosen()).toBe('Manage');
    press('ArrowLeft');
    expect(chosen()).toBe('Activity');
    press('ArrowLeft');
    expect(chosen()).toBe('Manage');
    press('ArrowRight');
    expect(chosen()).toBe('Activity');
    press('End');
    expect(chosen()).toBe('Manage');
    press('Home');
    expect(chosen()).toBe('Activity');
    press('ArrowRight', { shiftKey: true });
    press('ArrowRight', { altKey: true });
    expect(chosen()).toBe('Activity');
  });

  it('keeps the fired alerts where the platform keeps no log, and names a log that can’t be read', async () => {
    answers['notify.alerts'] = () => trpc({ items: [row({ status: 'fired', firedAt: '2026-12-02T09:30:00.000Z' })], evaluation: LIVE });
    answers['notify.alertTriggers'] = () => refusal(412, 'notify.alert_trigger_log_retention_unset');
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk />
        </TestSessionProvider>,
      ),
    );
    await settle();
    expect(host.querySelectorAll('[data-testid="perps-alert-fired"]')).toHaveLength(1);
    expect(q('[data-testid="perps-alert-fired"]')!.textContent).toContain('(price not known)');
    expect(q('[data-testid="perps-alerts-kept"]')).toBeNull();
    expect(q('[data-testid="perps-alerts"] [role="alert"]')).toBeNull();

    act(() => root.unmount());
    answers['notify.alertTriggers'] = () => refusal(500, 'INTERNAL_SERVER_ERROR');
    root = createRoot(host);
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk />
        </TestSessionProvider>,
      ),
    );
    await settle();
    expect(host.querySelectorAll('[data-testid="perps-alert-fired"]')).toHaveLength(1);
    expect(byText('Try again')).toBeDefined();
  });

  it('says when no alert can fire', async () => {
    answers['notify.alerts'] = () =>
      trpc({ items: [], evaluation: { markSource: 'dark', canFire: false, code: 'alert.price_unavailable' } });
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk />
        </TestSessionProvider>,
      ),
    );
    await settle();
    expect(q('[data-testid="perps-alerts-cannot-fire"]')?.textContent).toContain('the venue’s prices can’t be read');
  });

  it('signed out, offers sign-in and calls nothing', async () => {
    session.userId = null;
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk />
        </TestSessionProvider>,
      ),
    );
    await settle();
    expect(host.textContent).toContain('Sign in to set price alerts');
    expect(host.querySelector('a[href^="/login?redirect="]')).not.toBeNull();
    expect(calls).toEqual([]);
  });
});

describe('what a person may choose for an alert, and see of it afterwards (#16338, #16340)', () => {
  const open = async (start: AlertDialogState | null, panel = false) => {
    act(() =>
      root.render(
        <TestSessionProvider value={session}>
          <Desk panel={panel} start={start} />
        </TestSessionProvider>,
      ),
    );
    await settle();
  };
  const save = async () => {
    act(() => byText('Save alert')!.click());
    await settle();
  };
  const outcome = () => q('[data-testid="perps-alert-outcome"]')?.textContent;

  // Catches: a choice in the form that never reaches the request, so the alert fires once where every time was chosen; the field is optional.
  it('offers a repeat, an end, the price it watches and a note, and sends each one chosen', async () => {
    answers['notify.createAlert'] = () => refusal(500, 'INTERNAL_SERVER_ERROR');
    await open({ mode: 'create', symbol: 'BTC-PERP', price: '61000' });
    expect([...choice('Until').options].map((one) => one.text)).toEqual([
      'No end',
      '1 day from now',
      '7 days from now',
      '30 days from now',
    ]);
    expect([...choice('Price watched').options].map((one) => one.value)).toEqual(['mark', 'bid', 'ask', 'last']);
    type(choice('Repeat'), 'every_crossing');
    expect(trigger().value).toBe('crossing_up');
    expect([...trigger().options].map((one) => one.value).sort()).toEqual(['crossing', 'crossing_down', 'crossing_up']);
    expect(outcome()).toBe('This alert fires each time the price crosses its target.');
    type(choice('Until'), '30');
    type(choice('Price watched'), 'last');
    type(field('Note'), ' Sell half ');
    await save();
    expect(posted('notify.createAlert')).toEqual([
      {
        kind: 'price',
        market: { kind: 'venue', symbol: 'BTC-PERP' },
        direction: 'above',
        targetPrice: '61000',
        condition: 'crossing_up',
        frequency: 'every_crossing',
        source: 'last',
        expiresAt: new Date(TEST_NOW_MS + 30 * 86_400_000 - 60_000).toISOString(),
        message: 'Sell half',
      },
    ]);
  });

  // Catches: a repeat, end or note on offer where the service has no limit set, so saving is always refused.
  it('shows no control the server would refuse: no repeat, end or note where it sets no limit for them', async () => {
    answers['notify.alertQuota'] = () => trpc({ ...QUOTA, limits: { expiryDays: null, textLength: null, frequencies: ['once'] } });
    await open({ mode: 'create' });
    for (const hidden of ['Repeat', 'Until']) expect(choice(hidden), hidden).toBeUndefined();
    expect(host.textContent).not.toContain('Note');
    expect(choice('Price watched')).toBeDefined();
  });

  // Catches: the form changing the trader's own above or below while they type, or an alert that fires the moment it is saved without a word before.
  it('picks above or below from the price against the mark until the person picks, and says when it would fire at once', async () => {
    await open({ mode: 'create', symbol: 'BTC-PERP', price: '59000' });
    expect(trigger().value).toBe('less_than');
    expect(outcome()).toBe('This alert fires once, then stops.');
    type(field('Target price'), '61000');
    expect(trigger().value).toBe('greater_than');
    type(trigger(), 'less_than');
    expect(outcome()).toBe('The price is already there, so this fires the moment you save it.');
    type(field('Target price'), '62000');
    expect(trigger().value).toBe('less_than');
  });

  // Catches: a form opened from the chart that needs the mouse to save, because the focus starts outside it.
  it('Enter saves the form as it opened from a chart price', async () => {
    answers['notify.createAlert'] = () => trpc({ alert: row({ targetPrice: '61000' }), evaluation: LIVE });
    await open({ mode: 'create', symbol: 'BTC-PERP', price: '61000' });
    act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    await settle();
    expect(posted('notify.createAlert')).toHaveLength(1);
    expect(q('[data-testid="perps-alert-dialog"]')).toBeNull();
  });

  // Catches: the line under the target naming the mark while the alert watches the bid, so the trader measures from the wrong price; both are prices.
  it('names the price the alert watches under its target, and never the mark for one it can’t read', async () => {
    await open({ mode: 'create', symbol: 'BTC-PERP', price: '61000' });
    const said = () => q('[data-testid="perps-alert-dialog"]')!.textContent;
    expect(said()).toContain('Mark: 60,000');
    for (const [source, words] of [
      ['bid', 'Best bid: not known'],
      ['ask', 'Best ask: not known'],
      ['last', 'Last trade: not known'],
    ] as const) {
      type(choice('Price watched'), source);
      expect(said(), source).toContain(words);
      expect(said(), source).not.toContain('Mark:');
    }
    type(choice('Price watched'), 'mark');
    expect(said()).toContain('Mark: 60,000');
  });

  // Catches: an alert shown as On, with no word, on a market the venue took off its list, where it can never fire; its state is a valid one.
  it('warns on an alert still on or paused whose market is no longer listed, and only there', async () => {
    const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
    const gone = { marketId: 'GONE-PERP', market: { kind: 'venue', symbol: 'GONE-PERP' } } as const;
    answers['notify.alerts'] = () =>
      trpc({
        items: [
          row({ id: id(1), ...gone }),
          row({ id: id(2), ...gone, status: 'stopped' }),
          row({ id: id(3), ...gone, status: 'fired', firedAt: '2026-12-12T09:30:00.000Z' }),
          row({ id: id(4) }),
        ],
        evaluation: LIVE,
      });
    await open(null, true);
    act(() => byText('Manage')!.click());
    const warned = [...host.querySelectorAll('[data-testid="perps-alert-row"]')].map((one) => [
      one.querySelector('.pda-row-market')!.firstChild!.textContent,
      one.querySelector('[data-testid="perps-alert-state"]')!.textContent,
      one.querySelector('[data-testid="perps-alert-unlisted"]')?.textContent ?? null,
    ]);
    const words = 'This market is no longer listed, so this can’t fire now.';
    expect(warned.toSorted((a, b) => String(a).localeCompare(String(b)))).toEqual([
      ['BTC-PERP', 'On', null],
      ['GONE-PERP', 'Fired', null],
      ['GONE-PERP', 'On', words],
      ['GONE-PERP', 'Paused', words],
    ]);
  });

  // Catches: a paused, fired or run-out alert that is missing or offers a key that can't work; every state is a valid one.
  it('lists every alert with its state, end, note and last change, and only the control its state has', async () => {
    const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
    const hour = (n: number) => new Date(TEST_NOW_MS + n * 3_600_000).toISOString();
    answers['notify.alerts'] = () =>
      trpc({
        items: [
          row({ id: id(4), targetPrice: '4', status: 'expired', expiresAt: hour(-1) }),
          row({ id: id(3), targetPrice: '3', status: 'fired', firedAt: hour(-2), lastFiredAt: hour(-2), fireCount: 1 }),
          row({ id: id(2), targetPrice: '2', status: 'stopped' }),
          row({ id: id(1), targetPrice: '1', message: 'Sell half', expiresAt: hour(48), checkedAt: hour(0), frequency: 'every_crossing' }),
          row({ id: id(5), targetPrice: '5', status: 'cancelled' }),
        ],
        evaluation: LIVE,
      });
    answers['notify.alertTriggers'] = () => refusal(412, 'notify.alert_trigger_log_retention_unset');
    act(() => void savePreferences({ timeZone: 'UTC', timeZoneChosen: true }));
    await open(null, true);
    act(() => byText('Manage')!.click());
    expect(states()).toEqual(['On', 'Paused', 'Fired', 'Ran out']);
    expect(q('[data-testid="perps-alerts-on"]')?.textContent).toBe('1 on');
    const rows = [...host.querySelectorAll('[data-testid="perps-alert-row"]')];
    const said = (at: number, part: string) => rows[at]!.querySelector(`[data-testid="perps-alert-${part}"]`)?.textContent;
    expect(said(0, 'note')).toBe('Sell half');
    expect(said(0, 'when')).toBe('Until 15 Dec, 00:00 UTC · Changed 1 Dec, 08:00 UTC');
    expect(rows[0]!.textContent).toContain('At or above 1, every time');
    expect(said(2, 'last-fired')).toMatch(/^Fired .*22:00 UTC$/);
    const keys = rows.map((one) => [...one.querySelectorAll('button')].map((key) => key.title));
    expect(keys).toEqual([
      ['Pause', 'Edit', 'Copy', 'Delete'],
      ['Turn on', 'Edit', 'Copy', 'Delete'],
      ['Turn on', 'Edit', 'Copy', 'Delete'],
      ['Edit', 'Copy', 'Delete'],
    ]);
    act(() => void savePreferences({ timeZone: 'device', timeZoneChosen: false }));
  });

  // Catches: a key that sends the opposite state, or says the alert is on when the answer says it is paused.
  it('pauses an alert, and turns a fired one back on for its next crossing', async () => {
    const fired = row({ status: 'fired', firedAt: '2026-12-12T09:30:00.000Z' });
    answers['notify.alerts'] = () => trpc({ items: [row()], evaluation: LIVE });
    answers['notify.setAlertActive'] = () => trpc({ changed: true, alert: row({ status: 'stopped' }) });
    await open(null, true);
    answers['notify.alerts'] = () => trpc({ items: [fired], evaluation: LIVE });
    act(() => byLabel('Pause the alert on BTC-PERP at 65,000.5')!.click());
    await settle();
    expect(q('[data-testid="perps-alerts"] [role="status"]')?.textContent).toBe('Alert paused. It won’t fire until you turn it on.');
    answers['notify.setAlertActive'] = () => trpc({ changed: true, alert: row({ condition: 'crossing_up' }) });
    act(() => byLabel('Turn the alert on BTC-PERP at 65,000.5 back on')!.click());
    await settle();
    expect(q('[data-testid="perps-alerts"] [role="status"]')?.textContent).toBe(
      'Alert on. It fires the next time the price crosses 65,000.5.',
    );
    expect(posted('notify.setAlertActive')).toEqual([
      { id: ID, active: false },
      { id: ID, active: true },
    ]);
  });

  // Catches: a copy that quietly loses the note, the repeat or the price watched, all of them optional in the request.
  it('copies an alert into a new one, with its note, repeat and price watched', async () => {
    const kept = row({ condition: 'crossing_down', direction: 'below', frequency: 'every_crossing', source: 'bid', message: 'Buy back' });
    answers['notify.alerts'] = () => trpc({ items: [kept], evaluation: LIVE });
    answers['notify.createAlert'] = () => refusal(409, 'alert.quota_reached');
    await open(null, true);
    act(() => byLabel('Copy the alert on BTC-PERP at 65,000.5')!.click());
    expect(q('[data-testid="perps-alert-dialog"]')!.getAttribute('aria-label')).toBe('Add price alert');
    type(field('Target price'), '64000');
    await save();
    expect(posted('notify.createAlert')).toEqual([
      {
        kind: 'price',
        market: { kind: 'venue', symbol: 'BTC-PERP' },
        direction: 'below',
        targetPrice: '64000',
        condition: 'crossing_down',
        frequency: 'every_crossing',
        source: 'bid',
        message: 'Buy back',
      },
    ]);
    expect(q('[data-testid="perps-alert-dialog"] [role="alert"]')?.textContent).toBe(
      'You have 20 alerts on or paused, the most you can keep. Delete one first.',
    );
  });

  // Catches: an alert that watched the bid said to have fired at the mark; the wire calls every price it fired at markPrice.
  it('names the price an alert watched where it fired, in Activity and in Manage', async () => {
    const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
    const watchedPrices = ['bid', 'ask', 'last', 'mark'] as const;
    const firedAt = '2026-12-12T09:30:00.000Z';
    const items = watchedPrices.map((source, at) => row({ id: id(at + 1), status: 'fired', source, firedAt, fireCount: 1 }));
    answers['notify.alerts'] = () => trpc({ items, evaluation: LIVE });
    answers['notify.alertTriggers'] = () =>
      trpc({
        retentionDays: 7,
        items: items.map((one, at) => ({
          alertId: one.id,
          seq: 1,
          marketId: 'BTC-PERP',
          condition: 'greater_than',
          targetPrice: one.targetPrice,
          markPrice: `6500${at + 1}`,
          source: one.source,
          firedAt,
          notificationId: null,
          deliveries: [],
          webhook: null,
        })),
      });
    await open(null, true);
    const named = ['(best bid 65,001)', '(best ask 65,002)', '(last trade 65,003)', '(mark 65,004)'];
    expect([...host.querySelectorAll('.pda-row-mark')].map((one) => one.textContent).sort()).toEqual([...named].sort());
    act(() => byText('Manage')!.click());
    const last = [...host.querySelectorAll('[data-testid="perps-alert-last-fired"]')].map((one) =>
      one.textContent?.replace(/^.*?(?=\()/, ''),
    );
    expect(last.sort()).toEqual([...named].sort());
  });

  // Catches: a stretch in which nobody watched the price kept from the trader, who then trusts that nothing happened.
  it('says when nobody could check an alert’s price, and when it stopped being checked', async () => {
    const minutes = (n: number) => new Date(TEST_NOW_MS - n * 60_000).toISOString();
    const id = '22222222-2222-4222-8222-222222222222';
    answers['notify.alerts'] = () =>
      trpc({
        items: [
          row({ checkedAt: minutes(0), unwatched: { from: minutes(90), to: minutes(30) } }),
          row({ id, checkedAt: minutes(10) }),
          row({ id: id.replaceAll('2', '3'), checkedAt: minutes(1) }),
        ],
        evaluation: LIVE,
      });
    await open(null, true);
    const notes = [...host.querySelectorAll('[data-testid="perps-alert-unwatched"]')].map((one) => one.textContent);
    expect(notes).toHaveLength(2);
    expect(notes[0]).toMatch(/^Its price couldn’t be checked from .* to .*\. A touch in that time may have been missed\.$/);
    expect(notes[1]).toMatch(/^Its price was last checked .*\. A touch since then may have been missed\.$/);
  });

  it('says how alerts reach the person, and keeps the sound they chose', async () => {
    await open(null, true);
    expect(q('[data-testid="perps-alerts-ways"]')!.textContent).toContain('Alerts reach you here while INTAFACED is open.');
    const sound = q<HTMLSelectElement>('[data-testid="perps-alerts-arrival"] select')!;
    expect(sound.value).toBe('chime');
    type(sound, 'low');
    expect(currentPreferences().alertSound).toBe('low');
    type(sound, 'off');
    expect(byLabel('Play this sound')!.disabled).toBe(true);
    act(() => void savePreferences({ alertSound: 'chime' }));
  });
});

describe('stepping a price', () => {
  it('moves by one tick without a float, and never to zero or below', () => {
    expect(stepPrice('59000.5', '0.1', 1)).toBe('59000.6');
    expect(stepPrice('0.3', '0.1', -1)).toBe('0.2');
    expect(stepPrice('100', '0.01', -1)).toBe('99.99');
    expect(stepPrice('0.1', '0.1', -1)).toBe('0.1');
    expect(stepPrice('abc', '0.1', 1)).toBe('abc');
  });
});
