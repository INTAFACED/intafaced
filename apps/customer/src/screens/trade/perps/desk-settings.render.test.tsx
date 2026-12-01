// @vitest-environment happy-dom
// The perp desk's settings key: its menu (Settings, Privacy mode, Keyboard shortcuts, Help), and the settings dialog's
// Display page (accessible colours, privacy, sounds: the account's view record through this device's copy) and Orders
// page (each market kind's default time in force: the account's desk settings record).
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { currentPreferences, savePreferences } from '../../../shared/preferences';
import { DeskSettingsKey } from './DeskSettings';
import { DeskSettingsProvider, type DeskSettingsRecord, type DeskSettingsValue } from './desk-settings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let held: DeskSettingsValue;
let change: Mock<DeskSettingsRecord['change']>;

/** The account's record as the hook hands it out: ready, and a write that applies the change to what is held. */
function record(status: 'ready' | 'signed-out' = 'ready'): DeskSettingsRecord {
  return {
    record: status === 'ready' ? { status, value: held } : { status },
    change,
  };
}

/** The desk's layer the menu is drawn in, as PerpsFrame hands it over. */
const layer = createRef<HTMLDivElement>();

function draw(status: 'ready' | 'signed-out' = 'ready') {
  act(() =>
    root.render(
      <div data-palette="lime-a" className="pd" ref={layer}>
        <DeskSettingsProvider value={record(status)}>
          <DeskSettingsKey container={layer} />
        </DeskSettingsProvider>
      </div>,
    ),
  );
}

const q = <T extends Element = HTMLElement>(css: string) => host.querySelector<T>(css);
const testId = <T extends Element = HTMLElement>(id: string) => q<T>(`[data-testid="${id}"]`);

function openMenu() {
  act(() => testId<HTMLButtonElement>('perps-settings-key')!.click());
}
function openSettings() {
  openMenu();
  act(() => testId('perps-menu-settings')!.click());
}
function choose(select: HTMLSelectElement, value: string) {
  act(() => {
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  held = {};
  change = vi.fn<DeskSettingsRecord['change']>(async (update) => {
    held = update(held);
    return { ok: true };
  });
  savePreferences({ hideBalances: false, accessibleColours: false, soundLoading: false, soundTrading: false });
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('the perp desk’s settings menu', () => {
  it('lists Settings, Privacy mode, Keyboard shortcuts and Help, inside the desk’s palette', () => {
    draw();
    openMenu();
    const menu = q('[role="menu"]')!;
    expect(menu).not.toBeNull();
    expect(menu.closest('[data-palette="lime-a"]')).not.toBeNull();
    const items = [...menu.querySelectorAll('[role^="menuitem"]')];
    expect(items.map((el) => el.querySelector('.lt-menu-words')?.textContent ?? el.textContent)).toEqual([
      'Settings',
      'Privacy mode',
      'Keyboard shortcutsOff: the desk has no list of its keys to show.',
      'Help',
    ]);
    expect(testId('perps-menu-privacy')!.getAttribute('role')).toBe('menuitemcheckbox');
    expect(testId('perps-menu-privacy')!.getAttribute('aria-checked')).toBe('false');
    expect(testId('perps-menu-shortcuts')!.hasAttribute('data-disabled')).toBe(true);
  });

  it('Privacy mode turns on hiding balances, and shows it on', () => {
    draw();
    openMenu();
    act(() => testId('perps-menu-privacy')!.click());
    expect(currentPreferences().hideBalances).toBe(true);
    expect(testId('perps-menu-privacy')!.getAttribute('aria-checked')).toBe('true');
  });
});

describe('the settings dialog', () => {
  it('opens on Display, with the App pages listed, and moves to Orders', () => {
    draw();
    openSettings();
    const dialog = q('dialog[data-testid="perps-settings"]')!;
    expect(dialog.closest('[data-palette="lime-a"]')).not.toBeNull();
    expect(dialog.querySelector('h2')!.textContent).toBe('Settings');
    const nav = dialog.querySelector('nav')!;
    expect(nav.getAttribute('aria-label')).toBe('Settings pages');
    expect(nav.textContent).toBe('AppDisplayOrders');
    expect(testId('perps-settings-tab-display')!.getAttribute('aria-current')).toBe('page');
    expect(testId('perps-settings-display')).not.toBeNull();
    act(() => testId('perps-settings-tab-orders')!.click());
    expect(testId('perps-settings-tab-orders')!.getAttribute('aria-current')).toBe('page');
    expect(testId('perps-settings-orders')).not.toBeNull();
  });

  it('Display: the theme is dark only; accessible colours, privacy and both sounds are set, and Reset puts them back', () => {
    draw();
    openSettings();
    const theme = q<HTMLSelectElement>('[data-testid="perps-settings-display"] select')!;
    expect(theme.disabled).toBe(true);
    expect([...theme.options].map((o) => o.textContent)).toEqual(['Dark']);
    act(() => testId('perps-settings-accessible')!.click());
    act(() => testId('perps-settings-privacy')!.click());
    act(() => testId<HTMLInputElement>('perps-settings-sound-loading')!.click());
    act(() => testId<HTMLInputElement>('perps-settings-sound-trading')!.click());
    expect(currentPreferences()).toMatchObject({ accessibleColours: true, hideBalances: true, soundLoading: true, soundTrading: true });
    expect(testId('perps-settings-accessible')!.getAttribute('aria-checked')).toBe('true');
    expect(testId('perps-settings-display')!.textContent).toContain('The desk plays no sounds today');
    act(() => testId('perps-settings-display-reset')!.click());
    expect(currentPreferences()).toMatchObject({ accessibleColours: false, hideBalances: false, soundLoading: false, soundTrading: false });
  });

  it('Orders: a block per market kind; the perpetual time in force is written to the account, spot is parked, Reset forgets them', async () => {
    held = { chart: { mode: 'line' } };
    draw();
    openSettings();
    act(() => testId('perps-settings-tab-orders')!.click());
    const kinds = [...host.querySelectorAll('[data-testid="perps-settings-orders"] section')].map((s) => s.getAttribute('aria-label'));
    expect(kinds).toEqual(['Perpetuals', 'Spot']);
    const perp = testId<HTMLSelectElement>('perps-settings-tif-perpetual')!;
    expect(perp.value).toBe('');
    expect([...perp.options].map((o) => o.textContent)).toEqual([
      'The market’s own',
      'Good til cancelled',
      'Immediate or cancel',
      'Post only',
    ]);
    expect(testId<HTMLSelectElement>('perps-settings-tif-spot')!.disabled).toBe(true);
    expect(testId<HTMLSelectElement>('perps-settings-unit-perpetual')!.value).toBe('base');
    choose(perp, 'IOC');
    await act(async () => undefined);
    expect(change).toHaveBeenCalledTimes(1);
    expect(held).toEqual({ chart: { mode: 'line' }, orders: { perpetual: { timeInForce: 'IOC' } } });
    draw();
    expect(testId<HTMLSelectElement>('perps-settings-tif-perpetual')!.value).toBe('IOC');
    act(() => testId('perps-settings-orders-reset')!.click());
    await act(async () => undefined);
    expect(held).toEqual({ chart: { mode: 'line' } });
  });

  it('Orders: a refused write says so and keeps the saved choice; signed out, it asks for a sign-in', async () => {
    change = vi.fn<DeskSettingsRecord['change']>(async () => ({ ok: false, code: 'identity.preferences_unavailable' }));
    draw();
    openSettings();
    act(() => testId('perps-settings-tab-orders')!.click());
    choose(testId<HTMLSelectElement>('perps-settings-tif-perpetual')!, 'ALO');
    await act(async () => undefined);
    expect(testId('perps-settings-orders-problem')!.textContent).toBe(
      'Not saved: identity.preferences_unavailable. Your last saved choice stands.',
    );
    expect(held).toEqual({});
    draw('signed-out');
    expect(testId('perps-settings-orders-signed-out')!.textContent).toBe('Sign in to keep order defaults with your account.');
  });
});
