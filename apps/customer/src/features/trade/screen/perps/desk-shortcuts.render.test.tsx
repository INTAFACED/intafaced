// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { savePreferences } from '../../../../shared/preferences';
import { ShortcutsDialog } from './DeskShortcuts';
import { boundKey, keyMarketOf } from './desk-keys';
import { QUICK_TOOLS } from './drawing-keys';
import { DeskSettingsProvider, type DeskSettingsValue } from './desk-settings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let held: DeskSettingsValue;
let refuse: string | null;

const PERP = keyMarketOf('perpetual', { symbol: 'BTC-PERP', kind: 'perpetual' });
const draw = (keyMarket = PERP) =>
  act(() =>
    root.render(
      <DeskSettingsProvider
        value={{
          record: { status: 'ready', value: held },
          change: async (update) => {
            if (refuse) return { ok: false, code: refuse };
            held = update(held);
            return { ok: true };
          },
        }}
      >
        <ShortcutsDialog keyMarket={keyMarket} onClose={() => undefined} />
      </DeskSettingsProvider>,
    ),
  );
const at = (id: string) => host.querySelector<HTMLElement>(`[data-testid="perps-shortcuts-${id}"]`);
const press = async (code: string, key: string) => {
  await act(
    async () => void at('change-buyMarket')!.dispatchEvent(new KeyboardEvent('keydown', { code, key, bubbles: true, cancelable: true })),
  );
  draw();
};
const row = (action: string) => at(`change-${action}`)!.closest('.lo-kb-row')!;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  held = {};
  refuse = null;
  savePreferences({ deskKeys: true });
  draw();
  act(() => at('tab-trading')!.click());
  act(() => at('change-buyMarket')!.click());
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

// Catches: one key left on both Buy and Sell, or taken from Sell without a word; both are valid sets of keys and the next press sends an order.
it('a key another action holds is named under the row being changed, and a second press moves it there', async () => {
  await press('KeyS', 's');
  expect(row('buyMarket').querySelector('[role="alert"]')!.textContent).toBe(
    'S is already “Sell at market”. Press it again to use it here instead.',
  );
  expect(held).toEqual({});
  await press('KeyS', 's');
  expect(boundKey(held.keys, 'buyMarket')).toEqual({ code: 'KeyS', shift: false, alt: false });
  expect(boundKey(held.keys, 'sellMarket')).toBeNull();
  expect(row('buyMarket').querySelector('[role="status"]')!.textContent).toBe('“Buy at market” is now S. “Sell at market” has no key.');
});

// Catches: a trading key moved to another action by a different key than the one that was warned about; the key set stays valid.
it('a different key after a refusal is taken as its own choice, and never moves the first one', async () => {
  await press('KeyS', 's');
  await press('KeyF', 'f');
  expect(held, 'F is held too, so it is named first').toEqual({});
  await press('KeyV', 'v');
  expect(boundKey(held.keys, 'buyMarket')).toEqual({ code: 'KeyV', shift: false, alt: false });
  expect(boundKey(held.keys, 'sellMarket')?.code).toBe('KeyS');
  expect(boundKey(held.keys, 'flatten')?.code).toBe('KeyF');
});

// Catches: a trading key shown as changed when the account still holds the old one, so the next press does something else.
it('a key that could not be saved says so in words and keeps the old one', async () => {
  refuse = 'reply.unknown';
  await press('KeyV', 'v');
  expect(row('buyMarket').querySelector('[role="alert"]')!.textContent).toBe(
    'We couldn’t confirm that was saved. This page shows what your account holds now.',
  );
  expect(boundKey(held.keys, 'buyMarket')?.code).toBe('KeyB');
});

// Catches: a close or flatten key listed on a spot desk, or over a market of the other kind, where pressing it does nothing; every row is valid copy.
it.each([
  ['a perpetual', 'perpetual', { symbol: 'BTC-PERP', kind: 'perpetual' }, ['flatten', 'closePosition', 'cancelOrders']],
  ['a spot market', 'spot', { symbol: 'PURR-USDC', kind: 'spot' }, ['cancelOrders']],
  ['a spot market on a perpetual desk', 'perpetual', { symbol: 'PURR-USDC', kind: 'spot' }, []],
  ['a perpetual on a spot desk', 'spot', { symbol: 'BTC-PERP', kind: 'perpetual' }, []],
] as const)('over %s the list names only the market keys that work there', (_name, kind, market, works) => {
  draw(keyMarketOf(kind, market));
  expect(['flatten', 'closePosition', 'cancelOrders'].filter((action) => at(`change-${action}`))).toEqual(works);
  expect(at('change-buyMarket')).not.toBeNull();
});

// Catches: a drawing key that works but is listed nowhere, so a trader who types it by accident can't find out what it did.
it('every key that picks a drawing tool is listed with the words of what it draws', () => {
  act(() => at('tab-chart')!.click());
  const rows = [...host.querySelectorAll('.lo-kb-row')].map((one) => [
    one.querySelector('dt')!.textContent,
    [...one.querySelectorAll('kbd')].map((key) => key.textContent),
  ]);
  for (const { code } of QUICK_TOOLS) {
    const listed = rows.find(([, keys]) => keys!.length === 2 && keys![1] === code.replace('Key', ''));
    expect(listed?.[0], code).toMatch(/^Draw a /);
  }
});
