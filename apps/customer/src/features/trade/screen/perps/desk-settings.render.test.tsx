// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { currentPreferences, savePreferences } from '../../../../shared/preferences';
import { DeskSettingsKey, preloadSettingsDialogs } from './DeskSettings';
import { DeskSettingsProvider, type DeskSettingsRecord, type DeskSettingsValue } from './desk-settings';
import { chartSettingsKey } from '../../../charts';
import { TestSessionProvider } from '../../../session';

await preloadSettingsDialogs();

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let held: DeskSettingsValue;
let change: Mock<DeskSettingsRecord['change']>;

function record(status: 'ready' | 'signed-out' = 'ready'): DeskSettingsRecord {
  return {
    record: status === 'ready' ? { status, value: held } : { status },
    change,
  };
}

const layer = createRef<HTMLDivElement>();

function draw(status: 'ready' | 'signed-out' = 'ready') {
  act(() =>
    root.render(
      <TestSessionProvider value={{ api: {}, userId: 'u-1' }}>
        <div data-palette="lime-a" className="pd" ref={layer}>
          <DeskSettingsProvider value={record(status)}>
            <DeskSettingsKey container={layer} keyMarket={{ symbol: 'BTC-PERP', acts: [] }} />
          </DeskSettingsProvider>
        </div>
      </TestSessionProvider>,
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
function choose(list: HTMLElement, value: string) {
  act(() => list.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  act(() => list.querySelector<HTMLElement>(`[role="option"][data-value="${value}"]`)!.click());
}
function listed(list: HTMLElement) {
  act(() => list.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  const words = [...list.querySelectorAll('[role="option"]')].map((o) => o.textContent);
  act(() => list.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  return words;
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
  it('moves as the redesign does: the menu is the desk’s settings menu, and Privacy mode’s switch draws the desk’s own knob', () => {
    draw();
    openMenu();
    const menu = q('[role="menu"]')!;
    expect(menu.classList.contains('lo-settings-menu')).toBe(true);
    expect(testId('perps-menu-privacy')!.querySelector('.lt-menu-switch > .lo-switch-knob')).not.toBeNull();
  });

  it('Up, Down, Home and End move between the shortcuts’ groups, and only the chosen group is a Tab stop', () => {
    draw();
    openMenu();
    act(() => testId('perps-menu-shortcuts')!.click());
    const tabs = () => [...testId('perps-shortcuts')!.querySelectorAll<HTMLElement>('[role="tab"]')];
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
    act(() => tabs()[0]!.focus());
    expect(chosen()).toBe('General');
    press('ArrowDown');
    expect(chosen()).toBe('Trading');
    press('ArrowUp');
    expect(chosen()).toBe('General');
    press('End');
    expect(chosen()).toBe('Chart');
    press('ArrowDown');
    expect(chosen()).toBe('General');
    press('ArrowUp');
    expect(chosen()).toBe('Chart');
    press('Home');
    expect(chosen()).toBe('General');
    press('ArrowDown', { shiftKey: true });
    press('ArrowRight', { altKey: true });
    expect(chosen()).toBe('General');
  });

  it('Ctrl or ⌘ with / opens the shortcuts and closes them again', () => {
    draw();
    const press = () =>
      act(
        () => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: '/', metaKey: true, bubbles: true, cancelable: true })),
      );
    press();
    expect(testId('perps-shortcuts')).not.toBeNull();
    press();
    expect(testId('perps-shortcuts')).toBeNull();
  });

  it('the comma opens Settings, but not while typing, with a modifier held or with a dialog already open', () => {
    draw();
    const field = document.createElement('input');
    host.append(field);
    const press = (target: Element, init: KeyboardEventInit = {}) =>
      act(
        () =>
          void target.dispatchEvent(new KeyboardEvent('keydown', { key: ',', code: 'Comma', bubbles: true, cancelable: true, ...init })),
      );
    press(field);
    press(document.body, { metaKey: true });
    expect(testId('perps-settings')).toBeNull();
    openMenu();
    act(() => testId('perps-menu-shortcuts')!.click());
    press(document.body);
    expect(testId('perps-settings')).toBeNull();
    act(() => q<HTMLButtonElement>('[aria-label="Close keyboard shortcuts"]')!.click());
    press(document.body);
    expect(testId('perps-settings')).not.toBeNull();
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
  // Catches: a switch in General that changes nothing, or a Reset that leaves balances hidden or sounds on; each control is well formed on its own.
  it('General: every control changes something and says what it does; both sounds are set, and Reset puts them back', () => {
    draw();
    openSettings();
    const page = testId('perps-settings-display')!;
    expect(page.querySelector('[role="combobox"]'), 'a list of one choice is no setting').toBeNull();
    const switches = [...page.querySelectorAll('[role="switch"]')];
    expect(switches.map((one) => one.getAttribute('aria-label'))).toEqual(['Accessible colours', 'Privacy mode', 'Desk keys']);
    for (const one of switches) {
      const why = document.getElementById(one.getAttribute('aria-describedby') ?? '');
      expect(why && one.contains(why) ? why.textContent!.length : 0, one.getAttribute('aria-label')!).toBeGreaterThan(30);
    }
    act(() => testId('perps-settings-accessible')!.click());
    act(() => testId('perps-settings-privacy')!.click());
    act(() => testId<HTMLInputElement>('perps-settings-sound-loading')!.click());
    act(() => testId<HTMLInputElement>('perps-settings-sound-trading')!.click());
    expect(currentPreferences()).toMatchObject({ accessibleColours: true, hideBalances: true, soundLoading: true, soundTrading: true });
    expect(testId('perps-settings-accessible')!.getAttribute('aria-checked')).toBe('true');
    expect(testId('perps-settings-display')!.textContent).not.toContain('plays no sounds');
    act(() => testId<HTMLInputElement>('perps-settings-sound-loading')!.click());
    expect(currentPreferences().soundLoading).toBe(false);
    act(() => testId('perps-settings-display-reset')!.click());
    expect(currentPreferences()).toMatchObject({ accessibleColours: false, hideBalances: false, soundLoading: true, soundTrading: false });
  });

  it('Orders: a block per market kind; each kind’s time in force is written to the account, Reset forgets them', async () => {
    held = { chart: { mode: 'line' } };
    draw();
    openSettings();
    act(() => testId('perps-settings-tab-orders')!.click());
    const kinds = [...host.querySelectorAll('[data-testid="perps-settings-orders"] section')].map((s) => s.getAttribute('aria-label'));
    expect(kinds).toEqual(['Perpetuals', 'Spot', 'Options']);
    const perp = testId('perps-settings-tif-perpetual')!;
    expect(perp.dataset.value).toBe('');
    expect(listed(perp)).toEqual(['Market default', 'Good till cancelled', 'Immediate or cancel', 'Post only']);
    expect(testId('perps-settings-unit-perpetual')!.dataset.value).toBe('base');
    choose(perp, 'IOC');
    await act(async () => undefined);
    expect(change).toHaveBeenCalledTimes(1);
    expect(held).toEqual({ chart: { mode: 'line' }, orders: { perpetual: { timeInForce: 'IOC' } } });
    draw();
    expect(testId('perps-settings-tif-perpetual')!.dataset.value).toBe('IOC');
    choose(testId('perps-settings-tif-spot')!, 'ALO');
    await act(async () => undefined);
    expect(held.orders).toEqual({ perpetual: { timeInForce: 'IOC' }, spot: { timeInForce: 'ALO' } });
    draw();
    const spotUnit = testId('perps-settings-unit-spot')!;
    expect(listed(spotUnit)).toEqual(['Coins', 'Dollars']);
    choose(spotUnit, 'quote');
    await act(async () => undefined);
    expect(held.orders?.spot).toEqual({ timeInForce: 'ALO', sizeUnit: 'quote' });
    draw();
    expect(testId('perps-settings-unit-spot')!.dataset.value).toBe('quote');
    act(() => testId('perps-settings-orders-reset')!.click());
    await act(async () => undefined);
    expect(held).toEqual({ chart: { mode: 'line' } });
  });

  it('Orders: each list is the kit’s own, not the browser’s: it opens on a press and is chosen from with the keyboard', async () => {
    held = { chart: { mode: 'line' } };
    draw();
    openSettings();
    act(() => testId('perps-settings-tab-orders')!.click());
    const perp = testId('perps-settings-tif-perpetual')!;
    expect(perp.querySelector('select')).toBeNull();
    const key = perp.querySelector<HTMLButtonElement>('[role="combobox"]')!;
    expect(key.textContent).toBe('Market default');
    const down = (k: string) => act(() => key.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));
    down('ArrowDown');
    expect(key.getAttribute('aria-expanded')).toBe('true');
    expect(perp.querySelector('[role="listbox"]')).not.toBeNull();
    down('ArrowDown');
    down('ArrowDown');
    down('Enter');
    await act(async () => undefined);
    expect(key.getAttribute('aria-expanded')).toBe('false');
    down('ArrowDown');
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => void key.dispatchEvent(escape));
    expect(key.getAttribute('aria-expanded'), 'Escape closes the open list').toBe('false');
    expect(escape.defaultPrevented, 'and not the settings around it').toBe(true);
    const next = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => void key.dispatchEvent(next));
    expect(next.defaultPrevented, 'the next Escape is the settings’ own').toBe(false);
    expect(held).toEqual({ chart: { mode: 'line' }, orders: { perpetual: { timeInForce: 'IOC' } } });
  });

  it('Orders: a refused write says so and keeps the saved choice; signed out, it says they stay on this device', async () => {
    change = vi.fn<DeskSettingsRecord['change']>(async () => ({ ok: false, code: 'identity.preferences_unavailable' }));
    draw();
    openSettings();
    act(() => testId('perps-settings-tab-orders')!.click());
    choose(testId('perps-settings-tif-perpetual')!, 'ALO');
    await act(async () => undefined);
    expect(testId('perps-settings-orders-problem')!.textContent).toBe('That wasn’t saved, so your last saved choice stands. Try again.');
    expect(held).toEqual({});
    draw('signed-out');
    expect(testId('perps-settings-orders-signed-out')!.textContent).toBe(
      'Kept on this device. Sign in to use them on your other devices too.',
    );
  });
});

describe('the settings dialog’s Chart pages', () => {
  function openChart(page: 'display' | 'price' | 'data' | 'trading') {
    openSettings();
    act(() => testId(`perps-settings-tab-chart-${page}`)!.click());
  }
  const sw = (key: string) => testId<HTMLButtonElement>(`perps-settings-chart-${key}`)!;

  afterEach(() => localStorage.clear());

  it('each switch the chart draws is written to the account with the other eight as drawn', () => {
    draw();
    openChart('display');
    expect(sw('gridLines').getAttribute('aria-checked')).toBe('true');
    act(() => sw('gridLines').click());
    expect(change).toHaveBeenCalledTimes(1);
    expect(held.chart).toEqual({
      showName: true,
      showTime: true,
      showChange: true,
      priceScale: true,
      timeScale: true,
      logScale: false,
      gridLines: false,
      orderButton: true,
      alertLevels: true,
    });
    draw();
    expect(sw('gridLines').getAttribute('aria-checked')).toBe('false');
    act(() => testId('perps-settings-tab-chart-price')!.click());
    act(() => sw('logScale').click());
    expect(held.chart?.logScale).toBe(true);
    expect(held.chart?.gridLines).toBe(false);
  });

  it('carries this device’s chart settings over on the first read, and the account’s choice wins after', () => {
    localStorage.setItem(chartSettingsKey('u-1'), JSON.stringify({ timeScale: false, showChange: false }));
    held = { chart: { showChange: true } };
    draw();
    openChart('data');
    expect(sw('timeScale').getAttribute('aria-checked')).toBe('false');
    expect(sw('showChange').getAttribute('aria-checked')).toBe('true');
    act(() => sw('showTime').click());
    expect(held.chart).toMatchObject({ timeScale: false, showChange: true, showTime: false });
  });

  it('Show alerts is on until turned off, and the choice is kept with the account', () => {
    draw();
    openChart('display');
    expect(sw('alertLevels').getAttribute('aria-checked')).toBe('true');
    act(() => sw('alertLevels').click());
    expect(held.chart?.alertLevels).toBe(false);
  });

  it('Display: the chart type is picked, then its own colour', () => {
    draw();
    openChart('display');
    expect(testId('perps-settings-chart-lineColour')).toBeNull();
    for (const [mode, field, colour] of [
      ['line', 'lineColour', 'amber'],
      ['area', 'areaColour', 'cyan'],
      ['bars', 'barColour', 'pink'],
    ] as const) {
      pick(`mode-${mode}`);
      draw();
      pick(`${field}-${colour}`);
      expect(held.chart).toMatchObject({ mode, [field]: colour });
      draw();
    }
  });

  // Catches: a dead switch in the chart's settings for something this desk never draws; types allow every switch of the old chart.
  it('offers no switch the desk’s chart cannot draw', () => {
    held = { chart: { showName: true, orderButton: true } };
    draw();
    openSettings();
    for (const page of ['display', 'price', 'data', 'trading']) {
      act(() => testId(`perps-settings-tab-chart-${page}`)!.click());
      const dead = [...testId(`perps-settings-chart-${page}`)!.querySelectorAll<HTMLButtonElement>('[role="switch"]:disabled')];
      expect(
        dead.map((one) => one.getAttribute('aria-label')),
        page,
      ).toEqual([]);
    }
    expect(sw('showName')).toBeNull();
    expect(sw('orderButton')).toBeNull();
  });

  it('signed out, a chart page says what signing in gives and has the way there', () => {
    draw('signed-out');
    openChart('display');
    const page = testId('perps-settings-chart-signed-out')!;
    expect(page.textContent).toContain('Sign in to change how charts look');
    expect(page.querySelector('a')!.getAttribute('href')).toMatch(/^\/login/);
  });

  it('Escape closes the open colours alone and gives focus back to their square; so does a pick', async () => {
    draw();
    openChart('display');
    const square = () => testId<HTMLButtonElement>('perps-settings-colour-body-up')!;
    act(() => square().click());
    const cyan = testId<HTMLButtonElement>('perps-settings-colour-cyan')!;
    act(() => cyan.focus());
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => void cyan.dispatchEvent(escape));
    expect(testId('perps-settings-colour-grid')).toBeNull();
    expect(escape.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(square());
    act(() => square().click());
    await act(async () => testId<HTMLButtonElement>('perps-settings-colour-cyan')!.click());
    expect(document.activeElement).toBe(square());
  });

  it('Reset puts the page’s switches back to the chart’s defaults and keeps the other pages’', () => {
    held = { chart: { gridLines: false, logScale: true } };
    draw();
    openChart('price');
    act(() => testId('perps-settings-chart-price-reset')!.click());
    expect(held.chart?.logScale).toBe(false);
    expect(held.chart?.gridLines).toBe(false);
  });

  it('Chart colours: a square opens the palette, the pick is saved, a colour that would match the other side is refused, and Reset restores the default (#12903)', async () => {
    draw();
    openChart('display');
    const square = (part: string, side: string) => testId<HTMLButtonElement>(`perps-settings-colour-${part}-${side}`)!;
    expect(square('body', 'up').dataset.colour).toBe('up');
    expect(square('body', 'down').dataset.colour).toBe('down');
    act(() => square('body', 'up').click());
    expect(square('body', 'up').getAttribute('aria-expanded')).toBe('true');
    const grid = testId('perps-settings-colour-grid')!;
    expect([...grid.querySelectorAll('[data-testid^="perps-settings-colour-"]')].map((b) => b.getAttribute('data-testid'))).toEqual(
      ['up', 'down', 'lime', 'white', 'amber', 'pink', 'cyan'].map((c) => `perps-settings-colour-${c}`),
    );
    const taken = testId<HTMLButtonElement>('perps-settings-colour-down')!;
    expect(taken.disabled).toBe(true);
    expect(taken.getAttribute('aria-label')).toContain('up and down stay apart');
    await act(async () => testId<HTMLButtonElement>('perps-settings-colour-cyan')!.click());
    expect(held.chart?.candleColours?.body).toEqual({ up: 'cyan', down: 'down' });
    draw();
    expect(square('body', 'up').dataset.colour).toBe('cyan');
    expect(testId('perps-settings-colour-grid')).toBeNull();
    act(() => square('other', 'down').click());
    await act(async () => testId<HTMLButtonElement>('perps-settings-colour-pink')!.click());
    expect(held.chart?.candleColours?.other).toEqual({ up: 'up', down: 'pink' });
    await act(async () => testId('perps-settings-chart-display-reset')!.click());
    expect(held.chart?.candleColours).toBeUndefined();
    draw();
    expect(square('body', 'up').dataset.colour).toBe('up');
    expect(square('other', 'down').dataset.colour).toBe('down');
  });

  it('Chart colours heads its own section with no note under it, and with Accessible colours on its squares are off and say why', () => {
    draw();
    openChart('display');
    const section = testId('perps-settings-chart-colours')!;
    expect(section.querySelector('legend')!.className).toBe('lo-section-title');
    expect(section.querySelector('.lo-order-sublabel')).toBeNull();
    act(() => savePreferences({ ...currentPreferences(), accessibleColours: true }));
    draw();
    openChart('display');
    const square = testId<HTMLButtonElement>('perps-settings-colour-body-up')!;
    expect(square.disabled).toBe(true);
    const why = document.getElementById(square.getAttribute('aria-describedby')!)!;
    expect(why.textContent).toContain('Accessible colours is on');
  });

  it('a refused write says why and what to do, never its code, and the switch keeps what the account holds', async () => {
    change.mockImplementationOnce(async () => ({ ok: false, code: 'preferences.too_large' }));
    draw();
    openChart('display');
    await act(async () => sw('gridLines').click());
    expect(testId('perps-settings-chart-problem')!.textContent).toBe(
      'That wasn’t saved: your settings are full. Remove some drawings or indicators, then try again.',
    );
    expect(sw('gridLines').getAttribute('aria-checked')).toBe('true');
  });

  const box = (id: string) =>
    testId<HTMLInputElement>(`perps-settings-chart-${id}`)!.querySelector('input') ??
    testId<HTMLInputElement>(`perps-settings-chart-${id}`)!;
  const pick = (id: string) => act(() => box(id).click());

  it('Display: the zoom anchor, the crosshair snap and its target, the gridlines drawn and the candle parts are written to the account', () => {
    draw();
    openChart('display');
    pick('zoom-right');
    expect(held.chart?.zoom).toBe('right');
    expect(testId<HTMLFieldSetElement>('perps-settings-chart-snapTo')!.disabled).toBe(true);
    act(() => sw('snap').click());
    expect(held.chart?.snap).toBe(true);
    draw();
    expect(testId<HTMLFieldSetElement>('perps-settings-chart-snapTo')!.disabled).toBe(false);
    expect(
      [...testId<HTMLFieldSetElement>('perps-settings-chart-snapTo')!.querySelectorAll('label')].map((l) => l.textContent?.trim()),
    ).toEqual(['Open', 'Close', 'OHLC', 'High', 'Low']);
    pick('snapTo-high');
    expect(held.chart?.snapTo).toBe('high');
    pick('gridMode-vertical');
    expect(held.chart?.gridMode).toBe('vertical');
    pick('candleBody');
    pick('candleBorder');
    pick('candleWick');
    expect(held.chart).toMatchObject({ candleBody: false, candleBorder: false, candleWick: false });
    held = { chart: { ...held.chart, gridLines: false } };
    draw();
    expect(testId<HTMLFieldSetElement>('perps-settings-chart-gridMode')!.disabled).toBe(true);
  });

  it('Price: high and low, and the markers of the main market, compared markets and indicators', () => {
    draw();
    openChart('price');
    pick('highLow-on');
    expect(held.chart?.highLow).toBe(true);
    pick('mainName');
    pick('comparePriceLine');
    expect(held.chart).toMatchObject({ mainName: true, comparePriceLine: true });
    expect(box('studyLastLine').disabled).toBe(true);
    act(() => sw('studyMarkers').click());
    draw();
    expect(box('studyLastLabel').checked, 'the switch alone draws no label: it starts off, as in the redesign (#13058)').toBe(false);
    expect(box('compareName').checked, 'a compared market starts without its name on the label (#13058)').toBe(false);
    pick('studyLastLine');
    expect(held.chart).toMatchObject({ studyMarkers: true, studyLastLine: true });
    expect(box('countdown').checked, 'a desktop chart shows the time left in the candle from the start').toBe(true);
    pick('countdown');
    expect(held.chart?.countdown).toBe(false);
    draw();
    expect(box('countdown').checked, 'a trader who turned the countdown off keeps it off').toBe(false);
    pick('countdown');
    expect(held.chart?.countdown).toBe(true);
    act(() => sw('mainMarkers').click());
    draw();
    expect(held.chart?.mainMarkers).toBe(false);
    expect(box('countdown').disabled, 'the countdown is its own setting (#13058)').toBe(false);
    expect(box('mainPriceLine').disabled).toBe(true);
  });

  it('Trading: open orders by kind, open positions with the P&L unit, and stacked labels; Reset forgets them', () => {
    held = { chart: { gridLines: false } };
    draw();
    openChart('trading');
    pick('orderKinds-stopLimit');
    pick('orderKinds-limit');
    expect(held.chart?.orderKinds).toEqual({ stopLimit: false, limit: false });
    pick('pnlUnit-percent');
    expect(held.chart?.pnlUnit).toBe('percent');
    act(() => sw('stackLabels').click());
    act(() => sw('openPositions').click());
    act(() => sw('openOrders').click());
    expect(held.chart).toMatchObject({ stackLabels: false, openPositions: false, openOrders: false });
    draw();
    expect(box('orderKinds-market').disabled).toBe(true);
    expect(testId<HTMLFieldSetElement>('perps-settings-chart-pnlUnit')!.disabled, 'always selectable (#13058)').toBe(false);
    act(() => testId('perps-settings-chart-trading-reset')!.click());
    expect(held.chart).toEqual({ gridLines: false });
  });

  it('J-12921 Trading: Open P&L % carries an (i) saying how the percent is worked out, and pressing it never picks percent (S07d)', () => {
    held = { chart: { gridLines: false } };
    draw();
    openChart('trading');
    const tip = testId<HTMLButtonElement>('perps-settings-chart-pnlUnit-percent-tip');
    expect(tip, 'the redesign draws an (i) beside Open P&L % (S07d)').not.toBeNull();
    expect(tip!.getAttribute('aria-label')).toBe('How the percent is worked out');
    const described = document.getElementById(tip!.getAttribute('aria-describedby')!);
    expect(described!.textContent).toBe(
      'The position’s open P&L divided by its entry value, the entry price times the size, to two places.',
    );
    expect(testId('perps-settings-chart-pnlUnit-amount-tip'), 'Amount needs no (i)').toBeNull();
    act(() => tip!.click());
    expect(tip!.getAttribute('aria-expanded')).toBe('true');
    expect(box('pnlUnit-percent').checked, 'the (i) sits outside the option, so pressing it picks nothing').toBe(false);
    expect(held.chart).toEqual({ gridLines: false });
  });

  // Catches: the tick drawn but dead (disabled, or its choice not written to the account), as it was while the positions read went unused; types pass either way.
  it('J-12921 Trading: "Include option positions on underlying" is a tick after Open P&L %, on by default, kept with the account, waiting on Show open positions (S07d, C96)', () => {
    held = { chart: { gridLines: false } };
    draw();
    openChart('trading');
    const tick = box('optionPositions');
    expect(tick.closest('label')!.textContent).toBe('Include option positions on underlying');
    expect(tick.disabled).toBe(false);
    expect(tick.checked).toBe(true);
    const ids = [...document.querySelectorAll('[data-testid^="perps-settings-chart-"]')].map((n) => n.getAttribute('data-testid'));
    const at = (id: string) => ids.indexOf(`perps-settings-chart-${id}`);
    expect(at('pnlUnit-percent')).toBeLessThan(at('optionPositions'));
    expect(at('optionPositions')).toBeLessThan(at('stackLabels'));
    const tip = testId<HTMLButtonElement>('perps-settings-chart-optionPositions-tip')!;
    expect(tip.getAttribute('aria-label')).toBe('What option positions draw');
    expect(document.getElementById(tip.getAttribute('aria-describedby')!)!.textContent).toContain('drawn at its contract’s strike');
    act(() => tip.click());
    expect(held.chart, 'its (i) writes nothing').toEqual({ gridLines: false });
    act(() => tick.click());
    expect(held.chart).toEqual({ gridLines: false, optionPositions: false });
    draw();
    expect(box('optionPositions').checked).toBe(false);
    act(() => testId('perps-settings-chart-trading-reset')!.click());
    expect(held.chart).toEqual({ gridLines: false });
    held = { chart: { openPositions: false } };
    draw();
    expect(box('optionPositions').disabled).toBe(true);
  });

  it('Trading: option orders on the underlying are on by default; off is written to the account, Reset turns them back on', () => {
    held = { chart: { gridLines: false } };
    draw();
    openChart('trading');
    expect(sw('optionOrders').getAttribute('aria-checked')).toBe('true');
    expect(document.body.textContent).toContain('Include option orders on underlying');
    expect(document.body.textContent).not.toContain('There are no options here');
    act(() => sw('optionOrders').click());
    expect(held.chart).toEqual({ gridLines: false, optionOrders: false });
    draw();
    expect(sw('optionOrders').getAttribute('aria-checked')).toBe('false');
    act(() => testId('perps-settings-chart-trading-reset')!.click());
    expect(held.chart).toEqual({ gridLines: false });
  });
});

describe('Reset settings (#13832)', () => {
  const changed: DeskSettingsValue = {
    orders: { perpetual: { timeInForce: 'ALO', sizeUnit: 'quote' }, option: { timeInForce: 'IOC' } },
    chart: {
      gridLines: false,
      mode: 'line',
      compare: { 'BTC-PERP': ['ETH-PERP'] },
      intervalFavourites: ['5m', '4h'],
      drawings: { 'BTC-PERP': { version: 1, drawings: [], groups: [], hiddenAll: true } },
    },
  };
  const changeView = () =>
    savePreferences({ hideBalances: true, accessibleColours: true, soundLoading: false, soundTrading: true, deskKeys: false });
  const view = () => {
    const { hideBalances, accessibleColours, soundLoading, soundTrading, deskKeys } = currentPreferences();
    return { hideBalances, accessibleColours, soundLoading, soundTrading, deskKeys };
  };

  it('is a page of the settings that asks first: Cancel goes back to the page it was opened from and changes nothing', () => {
    held = structuredClone(changed);
    changeView();
    draw();
    openSettings();
    act(() => testId('perps-settings-tab-orders')!.click());
    const tab = testId<HTMLButtonElement>('perps-settings-tab-reset');
    expect(tab?.textContent).toBe('Reset settings');
    act(() => tab!.click());
    const page = testId('perps-settings-reset')!;
    expect(page.textContent).toContain('Reset settings?');
    expect(page.textContent).toContain('daily loss limit');
    expect(page.textContent).toContain('Kept: your layouts');
    expect(page.textContent).toContain('your drawings on every chart');
    expect(page.textContent).toContain('favourite intervals');
    act(() => testId<HTMLButtonElement>('perps-settings-reset-cancel')!.click());
    expect(testId('perps-settings-reset')).toBeNull();
    expect(testId('perps-settings-orders')).not.toBeNull();
    expect(change).not.toHaveBeenCalled();
    expect(held).toEqual(changed);
    expect(view()).toEqual({ hideBalances: true, accessibleColours: true, soundLoading: false, soundTrading: true, deskKeys: false });
  });

  it('confirmed, puts Display, Orders, the chart’s settings, comparisons and favourite intervals back in one write, keeping the drawings (#12967)', async () => {
    held = structuredClone(changed);
    changeView();
    draw();
    openSettings();
    act(() => testId<HTMLButtonElement>('perps-settings-tab-reset')!.click());
    await act(async () => testId<HTMLButtonElement>('perps-settings-reset-confirm')!.click());
    expect(change).toHaveBeenCalledTimes(1);
    expect(held.orders).toBeUndefined();
    expect(held.chart?.gridLines).toBe(true);
    expect(held.chart?.mode).toBeUndefined();
    expect(held.chart?.compare).toBeUndefined();
    expect(held.chart?.intervalFavourites).toBeUndefined();
    expect(held.chart?.drawings).toEqual(changed.chart?.drawings);
    expect(view()).toEqual({ hideBalances: false, accessibleColours: false, soundLoading: true, soundTrading: false, deskKeys: true });
    expect(testId('perps-settings-reset')).toBeNull();
    expect(testId('perps-settings-display')).not.toBeNull();
  });

  it('says so when the write is refused, and stays on its page', async () => {
    held = structuredClone(changed);
    change.mockResolvedValueOnce({ ok: false, code: 'preferences.version_conflict' });
    changeView();
    draw();
    openSettings();
    act(() => testId<HTMLButtonElement>('perps-settings-tab-reset')!.click());
    await act(async () => testId<HTMLButtonElement>('perps-settings-reset-confirm')!.click());
    expect(testId('perps-settings-reset-problem')?.textContent).toBe(
      'That wasn’t saved: your settings changed on another device at the same moment. Try again.',
    );
    expect(testId('perps-settings-reset')).not.toBeNull();
    expect(view()).toEqual({ hideBalances: true, accessibleColours: true, soundLoading: false, soundTrading: true, deskKeys: false });
  });
});
