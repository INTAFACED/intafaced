// @vitest-environment happy-dom
// The perp desk's alerts panel and alert dialog: create, edit and delete go through notify-api.ts to svc-notify's own
// records, with exactly what the person chose; a refusal is named; a bad price sends nothing; signed out, a sign-in link.
import { act, useState as useStateHook } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApiClient, type ApiClient } from '../../../shared/api';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { clockTime } from '../../../shared/time';
import type { PriceAlert } from '../../notifications/notify-api';
import { DeskAlerts, type AlertDialogState } from './DeskAlerts';
import { stepPrice } from './price-step';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const USER = 'user-1';
const ID = '11111111-1111-4111-8111-111111111111';
const session: { api: ApiClient | null; userId: string | null } = { api: null, userId: USER };
vi.mock('../../../features/session/session', () => ({ useSession: () => session }));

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
  // The rest of what svc-notify sends on every alert (`priceAlertOutput`), at a plain one-shot alert's values.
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

/** The desk's frame, as far as the alerts need it: the panel open, and the dialog the panel or the chart opens. */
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

/** Lets each answer's promises run: the fake fetch answers at once, so a few turns of the microtask queue settle it. */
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
/** The alert's market: the key that shows it, and the desk's market search it opens. */
const marketKey = () => q<HTMLButtonElement>('[data-testid="perps-alert-market"]')!;
const shownMarket = () => marketKey().textContent;
const search = () => q('[data-testid="perps-market-search"]');
const posted = (path: string) => calls.filter((c) => c.path === path).map((c) => c.body);

describe('the perp desk alerts panel', () => {
  it('shows its empty state, and Add alert creates one on the venue market through notify.createAlert', async () => {
    act(() => root.render(<Desk />));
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
    act(() => root.render(<Desk />));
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

  it('deletes an alert through notify.deleteAlert and reads the list again', async () => {
    answers['notify.alerts'] = () => trpc({ items: [row()], evaluation: LIVE });
    act(() => root.render(<Desk />));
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
    act(() => root.render(<Desk panel={false} start={{ mode: 'create' }} />));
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

  it('a spot pair typed in the market search is chosen, and the alert is made on that pair; one the venue no longer lists is refused with today’s words (#13289)', async () => {
    act(() => root.render(<Desk panel={false} start={{ mode: 'create' }} />));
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

  it('a fired alert moves from Manage to Activity with its price and time, and is there after a reload (#12735)', async () => {
    const firedAt = '2026-12-02T09:30:00.000Z';
    const fired = row({ status: 'fired', firedAt });
    const open = row({ id: '22222222-2222-4222-8222-222222222222', targetPrice: '70000' });
    const firedRows = () => [...host.querySelectorAll('[data-testid="perps-alert-fired"]')].map((one) => one.textContent);
    answers['notify.alerts'] = () => trpc({ items: [row(), open], evaluation: LIVE });
    act(() => root.render(<Desk />));
    await settle();
    expect(host.querySelectorAll('[data-testid="perps-alert-row"]')).toHaveLength(2);
    act(() => byText('Activity')!.click());
    expect(q('[data-testid="perps-alerts"]')!.textContent).toContain('None of your alerts has fired.');

    // It fires: the list is the first to say so, before the log is read again.
    answers['notify.alerts'] = () => trpc({ items: [fired, open], evaluation: LIVE });
    answers['notify.deleteAlert'] = () => trpc({ deleted: false });
    act(() => byText('Manage')!.click());
    act(() => byLabel('Delete the alert on BTC-PERP at 65000.5')!.click());
    await settle();
    expect(host.querySelectorAll('[data-testid="perps-alert-row"]')).toHaveLength(1);
    act(() => byText('Activity')!.click());
    const said = `BTC-PERPRose above 65000.5${clockTime(Date.parse(firedAt), 'device')}`;
    expect(firedRows()).toEqual([said]);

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
    act(() => root.render(<Desk />));
    await settle();
    expect(firedRows()).toEqual([said]);
    expect(q('time')!.getAttribute('datetime')).toBe(firedAt);
  });

  it('keeps the fired alerts where the platform keeps no log, and names a log that can’t be read', async () => {
    answers['notify.alerts'] = () => trpc({ items: [row({ status: 'fired', firedAt: '2026-12-02T09:30:00.000Z' })], evaluation: LIVE });
    answers['notify.alertTriggers'] = () => refusal(412, 'notify.alert_trigger_log_retention_unset');
    act(() => root.render(<Desk />));
    await settle();
    expect(host.querySelectorAll('[data-testid="perps-alert-fired"]')).toHaveLength(1);
    expect(q('[data-testid="perps-alerts"] [role="alert"]')).toBeNull();

    act(() => root.unmount());
    answers['notify.alertTriggers'] = () => refusal(500, 'INTERNAL_SERVER_ERROR');
    root = createRoot(host);
    act(() => root.render(<Desk />));
    await settle();
    expect(host.querySelectorAll('[data-testid="perps-alert-fired"]')).toHaveLength(1);
    expect(byText('Try again')).toBeDefined();
  });

  it('signed out, offers sign-in and calls nothing', async () => {
    session.userId = null;
    act(() => root.render(<Desk />));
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

// The dialog's layout is its stylesheet's: a native select never wraps, so it keeps room for a dropdown indicator, and on a
// phone takes the dialog's whole width.
