// @vitest-environment happy-dom
// What the perp desk keeps with the account, set on one device and read back as a second one would: nothing carried over
// but the account's record, which a stand-in for identity's door keeps as the real one does (its schema, compare-and-set).
import { deskSettingsValueSchema } from '@intafaced/contracts/desk-settings-preferences';
import { Table } from '@intafaced/ui/lit/templates';
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDeskSort } from '../../../features/trade/venue/VenueKit';
import { TableSortsProvider } from '../../../features/trade/venue/table-sort';
import { FRESH_STORE, storeKey } from '../../charts/studies/model';
import type { DeskMarket } from '../desk/market';
import { DeskChartTools, type DeskChartMenu } from './DeskChartTools';
import { DeskSettingsKey } from './DeskSettings';
import { DeskSettingsProvider, keptSettings, tableSortsOf, useDeskSettings } from './desk-settings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { session, door } = vi.hoisted(() => {
  const door = { version: 0, value: null as unknown, refuse: null as string | null, check: (value: unknown) => value };
  const namespace = 'trade.desk.settings';
  const call = async (_record: unknown, input: { namespace: string; value?: unknown; ifVersion?: number }) => {
    if (input.namespace !== namespace) return { ok: false, reason: 'refused', message: 'not this test' };
    if (input.ifVersion === undefined) return { ok: true, data: { namespace, version: door.version, value: door.value } };
    if (door.refuse) return { ok: false, reason: 'refused', code: door.refuse, message: door.refuse };
    if (input.ifVersion !== door.version) return { ok: false, reason: 'refused', status: 409, code: 'CONFLICT', message: 'conflict' };
    door.value = door.check(JSON.parse(JSON.stringify(input.value)));
    door.version += 1;
    return { ok: true, data: { namespace, version: door.version, value: door.value, outcome: 'stored' } };
  };
  return { door, session: { api: { call, rest: () => new Promise(() => undefined) }, userId: 'u-1' as string | null } };
});
vi.mock('../../../features/session/session', () => ({ useSession: () => session }));
vi.mock('../../../features/session', () => ({ useSession: () => session, useApi: () => session.api }));
vi.mock('../../charts/owner-values', async (original) => ({
  ...(await original<typeof import('../../charts/owner-values')>()),
  useChartOwnerCounts: () => ({ status: 'loading' }),
}));

const BTC: DeskMarket = {
  symbol: 'BTC-PERP',
  base: 'BTC',
  quote: 'USDC',
  tickSize: '1',
  lotSize: '0.001',
  minAmount: null,
  minCost: null,
  open: true,
  state: 'OPEN',
};
const ROWS = [
  { id: 'a', pnl: '1' },
  { id: 'b', pnl: '3' },
  { id: 'c', pnl: '2' },
];

function Sorted({ table }: { table: string }) {
  const sorting = useDeskSort(table, ROWS, { pnl: { type: 'decimal', value: (row) => row.pnl } }, true);
  return (
    <div data-table={table}>
      <Table
        caption={table}
        {...sorting.sortProps}
        columns={sorting.columns([{ key: 'pnl', label: 'PnL', cell: (row) => <i>{row.id}</i> }])}
        rows={sorting.rows}
        rowKey={(row) => row.id}
      />
    </div>
  );
}

function Desk({ menu }: { menu: DeskChartMenu }) {
  const settings = useDeskSettings();
  const layer = useRef<HTMLDivElement>(null);
  return (
    <DeskSettingsProvider value={settings}>
      <TableSortsProvider value={tableSortsOf(settings)}>
        <output>{JSON.stringify(keptSettings(settings.record))}</output>
        <DeskSettingsKey />
        {['positions', 'orders', 'watchlist:venue-perpetuals'].map((table) => (
          <Sorted key={table} table={table} />
        ))}
        <DeskChartTools
          idPrefix="t"
          root={layer}
          host={null}
          bars={[]}
          market={BTC}
          markets={[BTC]}
          interval="1h"
          open={{ id: menu, at: {} }}
          onClose={() => undefined}
        />
      </TableSortsProvider>
    </DeskSettingsProvider>
  );
}

let host: HTMLDivElement;
let root: Root;
/** A device opens the desk: what another one kept on itself is not there. `same` is this device after a reload. */
async function open(menu: DeskChartMenu = 'drawings', same = false) {
  if (root) act(() => root.unmount());
  host?.remove();
  if (!same) localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Desk menu={menu} />));
}
const q = <T extends Element = HTMLElement>(css: string) => document.querySelector<T>(css)!;
const press = (el: Element | null | undefined) => {
  if (!el) throw new Error('nothing to press');
  return act(async () => (el as HTMLElement).click());
};
const choose = (id: string, value: string) =>
  act(async () => {
    const select = q<HTMLSelectElement>(`[data-testid="${id}"]`);
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
async function ordersPage() {
  await press(q('[data-testid="perps-settings-key"]'));
  await press(q('[data-testid="perps-menu-settings"]'));
  await press(q('[data-testid="perps-settings-tab-orders"]'));
}
const order = (table: string) => [...document.querySelectorAll(`[data-table="${table}"] tbody i`)].map((el) => el.textContent).join('');
const indicators = () => [...document.querySelectorAll('[data-testid="perps-fly-studies"] .lo-fly-row--plain')].map((el) => el.textContent);

beforeEach(() => {
  door.version = 0;
  door.value = null;
  door.refuse = null;
  door.check = (value) => deskSettingsValueSchema.parse(value);
  session.userId = 'u-1';
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
});

/** Takes off the one indicator the desk was opened with. */
async function removeVolume() {
  expect(indicators()).toHaveLength(1);
  await press(q('[data-testid="perps-fly-studies"] .lo-fly-row--plain'));
  await press([...document.querySelectorAll('dialog button, [role="dialog"] button')].find((b) => b.textContent?.startsWith('Remove')));
}

describe('what the desk keeps with the account, on a second device', () => {
  it('the chart’s indicators', async () => {
    door.value = { chart: { studies: FRESH_STORE } };
    await open('studies');
    await removeVolume();
    expect(indicators()).toEqual([]);
    await open('studies');
    expect(indicators()).toEqual([]);
  });

  it('indicators the account refuses go back, and say so', async () => {
    door.value = { chart: { studies: FRESH_STORE } };
    await open('studies');
    door.refuse = 'identity.preferences_value_too_large';
    await removeVolume();
    expect(indicators()).toHaveLength(1);
    expect(q('[data-testid="perps-studies-not-saved"]').textContent).toContain('identity.preferences_value_too_large');
  });

  it('the sorting of positions, orders and the watchlist, each its own', async () => {
    await open();
    for (const table of ['positions', 'orders', 'watchlist:venue-perpetuals']) await press(q(`[data-table="${table}"] th button`));
    await press(q('[data-table="orders"] th button'));
    await open();
    expect(['positions', 'orders', 'watchlist:venue-perpetuals'].map(order)).toEqual(['bca', 'acb', 'bca']);
  });

  it('the drawing tools’ snap to data', async () => {
    await open();
    expect(q('[data-draw="Snap to data"]').getAttribute('aria-pressed')).toBe('false');
    await press(q('[data-draw="Snap to data"]'));
    await open();
    expect(q('[data-draw="Snap to data"]').getAttribute('aria-pressed')).toBe('true');
  });

  it('the order size in dollars, and the options time in force', async () => {
    await open();
    await ordersPage();
    await choose('perps-settings-unit-perpetual', 'quote');
    await choose('perps-settings-tif-option', 'FOK');
    await open();
    await ordersPage();
    expect(q<HTMLSelectElement>('[data-testid="perps-settings-unit-perpetual"]').value).toBe('quote');
    expect(q<HTMLSelectElement>('[data-testid="perps-settings-tif-option"]').value).toBe('FOK');
  });

  it('an account’s older settings still open, and a change keeps them', async () => {
    door.value = { orders: { perpetual: { timeInForce: 'ALO', sizeUnit: 'contracts' } }, chart: { interval: '4h', gridLines: false } };
    door.version = 7;
    await open();
    await press(q('[data-draw="Snap to data"]'));
    expect(door.value).toEqual({
      orders: { perpetual: { timeInForce: 'ALO', sizeUnit: 'contracts' } },
      chart: { interval: '4h', gridLines: false, drawingSnap: true },
    });
  });

  it('changes made at once are all kept', async () => {
    await open();
    await act(async () => {
      for (const table of ['positions', 'orders', 'watchlist:venue-perpetuals'])
        q<HTMLElement>(`[data-table="${table}"] th button`).click();
      q<HTMLElement>('[data-draw="Snap to data"]').click();
    });
    expect(Object.keys((door.value as { sorts: object }).sorts)).toHaveLength(3);
    expect(door.value).toMatchObject({ chart: { drawingSnap: true } });
  });
});

it('signed out, they stay on this device and reach no account', async () => {
  session.userId = null;
  await open();
  await press(q('[data-table="positions"] th button'));
  await press(q('[data-draw="Snap to data"]'));
  await ordersPage();
  await choose('perps-settings-unit-perpetual', 'quote');
  await choose('perps-settings-tif-option', 'IOC');
  await open('drawings', true);
  expect(order('positions')).toBe('bca');
  expect(q('[data-draw="Snap to data"]').getAttribute('aria-pressed')).toBe('true');
  expect(JSON.parse(q('output').textContent!).orders).toEqual({ perpetual: { sizeUnit: 'quote' }, option: { timeInForce: 'IOC' } });
  expect(door.version).toBe(0);
  localStorage.setItem(storeKey(null, 'perp-desk'), JSON.stringify(FRESH_STORE));
  await open('studies', true);
  await removeVolume();
  await open('studies', true);
  expect(indicators()).toEqual([]);
});
