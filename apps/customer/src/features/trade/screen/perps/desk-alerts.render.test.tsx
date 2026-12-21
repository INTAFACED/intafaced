// @vitest-environment happy-dom
import { act, useState as useStateHook } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient, type ApiClient } from '../../../../shared/api';
import type { VenueMarket } from '../../venue-api';
import { savePreferences } from '../../../../shared/preferences';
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
    expect(dialog.textContent).toContain('Mark: 60000');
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
    expect(rows[0]!.textContent).toContain('Falls below 59000.6');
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
    act(() => byLabel('Edit the alert on BTC-PERP at 65000.5')!.click());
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
    expect([...host.querySelectorAll('[data-testid="perps-alert-row"]')].map((one) => one.textContent)).toEqual([
      'BTC/USDC on INTAFACEDRises above 6500',
      'ETH/USDC on INTAFACEDRises above 90Its price can’t be read, so this can’t fire now.',
      'Market no longer listedRises above 7',
    ]);
    act(() => byLabel('Edit the alert on BTC/USDC on INTAFACED at 6500')!.click());
    await settle();
    expect(field('Market').value).toBe('BTC/USDC on INTAFACED');
    act(() => byText('Mark: 6000.15')!.click());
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
    act(() => byLabel('Delete the alert on BTC-PERP at 65000.5')!.click());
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
    act(() => byText('Mark: 3000')!.click());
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
    expect(q('[data-testid="perps-alert-dialog"]')!.textContent).toContain('Mark: 3000');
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
    expect(q('[data-testid="perps-alert-dialog"]')!.textContent).toContain('Mark: 3000');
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
    expect(q('[data-testid="perps-alert-dialog"]')!.textContent).toContain('Mark: 3000');
    act(() => byLabel('Increase target price')!.click());
    expect(field('Target price').value).toBe('3000.01');
    chooseMarket('btc', 'BTC-PERP');
    expect(field('Target price').value).toBe('3000.01');
    expect(q('[data-testid="perps-alert-dialog"]')!.textContent).toContain('Mark: 60000');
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

  it('a fired alert moves from Manage to Activity with its price and time, and is there after a reload (#12735)', async () => {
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
    act(() => byLabel('Delete the alert on BTC-PERP at 65000.5')!.click());
    await settle();
    expect(host.querySelectorAll('[data-testid="perps-alert-row"]')).toHaveLength(1);
    act(() => byText('Activity')!.click());
    const said = (mark: string) => `BTC-PERPRose above 65000.5 (${mark})${clockTime(Date.parse(firedAt), 'device')}`;
    expect(firedRows()).toEqual([said('mark not known')]);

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
    expect(firedRows()).toEqual([said('mark 65001')]);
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
    expect(rowsOf(days[0]!)).toEqual(['PURR-USDCRose above 0.21 (mark 0.21)12:05 UTC']);
    expect(rowsOf(days[1]!)).toEqual(['BTC-PERPRose above 61000 (mark 61000)10:40 UTC', 'ETH-PERPRose above 3000 (mark 3000)08:15 UTC']);
    act(() => void savePreferences({ timeZone: 'device', timeZoneChosen: false }));
  });

  // Catches: an alert that fired before the log's window coming back as a row with no price under "Kept for 7 days", or
  // the day count fixed in the words instead of read from the service. Both are values, so types and the schema pass,
  // and no other Activity test lists an alert older than the window, or a window other than 7 days.
  it('each Activity row shows the mark it fired at, as the inbox notice does, and the panel says how many days it keeps (#16341)', async () => {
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
    expect(rules()).toEqual(['Rose above 65000.5 (mark 65017.25)']);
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
    expect(q('[data-testid="perps-alert-fired"]')!.textContent).toContain('(mark not known)');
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

describe('stepping a price', () => {
  it('moves by one tick without a float, and never to zero or below', () => {
    expect(stepPrice('59000.5', '0.1', 1)).toBe('59000.6');
    expect(stepPrice('0.3', '0.1', -1)).toBe('0.2');
    expect(stepPrice('100', '0.01', -1)).toBe('99.99');
    expect(stepPrice('0.1', '0.1', -1)).toBe('0.1');
    expect(stepPrice('abc', '0.1', 1)).toBe('abc');
  });
});
