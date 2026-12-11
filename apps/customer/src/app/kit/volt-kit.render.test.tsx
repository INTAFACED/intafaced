// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// The candle chart's engine reads resolved colours from the page, which happy-dom cannot give (it throws "Failed to parse
// color" after the test); here the chart is its labelled frame with its candles counted. The drawn chart is in the pictures.
vi.mock('../../features/trade/screen/chart/PriceChart', () => ({
  PriceChart: ({ candles, labels }: { candles: readonly unknown[]; labels: { chart: string } }) => (
    <div className="pc-root" role="img" aria-label={labels.chart} data-candles={candles.length} />
  ),
}));

// Signed out, the boot refresh answered: the kit page needs no session, and nothing on it reads.
vi.mock('../../features/session/session', async (original) => {
  const real = await original<typeof import('../../features/session/session')>();
  const api = {
    query: () => new Promise(() => undefined),
    mutate: () => new Promise(() => undefined),
    canWrite: () => false,
    call(
      this: { query: (...args: never[]) => unknown; mutate: (...args: never[]) => unknown },
      record: { kind: string; module: string; path: string; output: unknown },
      input?: unknown,
      opts?: unknown,
    ) {
      return Reflect.apply(record.kind === 'query' ? this.query : this.mutate, this, [
        record.module,
        record.path,
        input,
        record.output,
        opts,
      ]);
    },
  };
  const value = {
    session: null,
    userId: null,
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
    mode: 'Personal',
    profiles: { list: [], business: null, select: () => undefined },
    enterSubAccount: async () => ({ ok: false }),
    leaveSubAccount: async () => ({ ok: false }),
  };
  return { ...real, useSession: () => value as never, useApi: () => api as never };
});

import { App } from '../App';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeAll(async () => {
  await import('./VoltKit');
}, 60_000);

let host: HTMLDivElement;
let root: Root;
const html = document.documentElement;

beforeEach(() => {
  delete html.dataset.look;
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
  await act(async () => {
    await vi.waitFor(() =>
      expect(Boolean(host.querySelector('[data-testid="volt-kit"]')) || Boolean(host.textContent?.includes('Page not found'))).toBe(true),
    );
  });
}

// The blocks intafaced issue 9302 lists, in its order, with the parts issues 9326 and 9563 add.

describe('the Volt kit page (intafaced issue 9302), with Volt the only look (issue 9315)', () => {
  it('/kit: the arrow keys move focus between the range pills, wrapping, Home and End to the ends, without pressing one', async () => {
    await open('/kit');
    const ranges = host.querySelector('[data-testid="kit-ranges"]')!;
    const pill = (label: string) => [...ranges.querySelectorAll('button')].find((b) => b.textContent === label)!;
    const press = (key: string) =>
      act(() => {
        (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      });
    act(() => pill('6M').focus());
    press('ArrowRight');
    expect(document.activeElement).toBe(pill('1Y'));
    press('ArrowLeft');
    expect(document.activeElement).toBe(pill('6M'));
    press('End');
    expect(document.activeElement).toBe(pill('All'));
    press('ArrowRight');
    expect(document.activeElement, 'wraps to the first').toBe(pill('1D'));
    press('Home');
    expect(document.activeElement).toBe(pill('1D'));
    expect(pill('1D').getAttribute('aria-pressed'), 'moving focus presses nothing').toBe('true');
    expect(ranges.querySelectorAll('button[aria-pressed="true"]')).toHaveLength(1);
    // The bar's sections answer the arrows the same way.
    const tabs = [...host.querySelectorAll('[data-testid="kit-room-bar"] [role="group"] button')] as HTMLElement[];
    act(() => tabs[0]!.focus());
    press('ArrowRight');
    expect(document.activeElement).toBe(tabs[1]);
  });

  it('/kit shows the markets list: chips filter, headers sort with aria-sort, and only the rows near the view are drawn', async () => {
    await open('/kit');
    const list = host.querySelector('[data-testid="volt-kit"] [data-block="list"]')!;
    const rows = () => [...list.querySelectorAll<HTMLElement>('tbody tr[data-symbol]')];
    const table = list.querySelector('table')!;
    expect(table.getAttribute('aria-rowcount'), 'all 120 TEST rows are counted').toBe('121');
    expect(rows().length, 'only a window of them is drawn').toBeLessThan(120);
    expect(rows()[0]?.querySelector('svg[role="img"][aria-label]'), 'each row has a named sparkline').not.toBeNull();

    const price = list.querySelector<HTMLButtonElement>('button[aria-label="Sort by Price"]')!;
    expect(price.closest('th')?.getAttribute('aria-sort')).toBe('none');
    await act(async () => price.click());
    expect(price.closest('th')?.getAttribute('aria-sort'), 'a figure sorts largest first').toBe('descending');
    const prices = rows().map((r) => r.querySelectorAll('td')[1]!.textContent!);
    expect(prices.slice(0, 3)).toEqual(prices.slice(0, 3).sort((a, b) => Number(b) - Number(a)));

    const chips = list.querySelector('[role="group"][aria-label="Filter by change"]')!;
    const chip = (name: string) => [...chips.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === name)!;
    expect(chip('All').getAttribute('aria-pressed')).toBe('true');
    await act(async () => chip('Losers').click());
    expect(chip('Losers').getAttribute('aria-pressed')).toBe('true');
    expect(rows().length, '40 losers is a short list: every row is drawn').toBe(40);
    expect(rows().every((r) => r.querySelectorAll('td')[2]!.textContent!.startsWith('-'))).toBe(true);
    await act(async () => chip('Losers').click());
    expect(chips.querySelector('[aria-pressed="true"]'), 'pressing the chip in force again turns the filter off').toBeNull();

    // happy-dom lays nothing out (each measured row is 0 tall), so the drawn window may start anywhere in the list.
    const start = Number(rows()[0]!.dataset.index);
    const first = rows()[0]!.querySelector<HTMLElement>('.lt-row-link')!;
    first.focus();
    await act(async () => first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true })));
    expect(document.activeElement?.closest('tr')?.dataset.index, 'ArrowDown moves to the next row').toBe(String(start + 1));
  });

  it('/kit shows the money parts issue 9563 adds, and the info tip opens on focus, tap and hover and closes on Escape', async () => {
    await open('/kit');
    const block = host.querySelector('[data-testid="volt-kit"] [data-block="money-parts"]')!;
    expect(block.querySelector('[data-slot="asset-icon"][data-asset="BTC"] svg'), 'a listed asset draws its art').not.toBeNull();
    expect(
      block.querySelector('[data-slot="asset-icon"][data-asset="XYZ"]')?.getAttribute('data-fallback'),
      'an unknown asset is lettered',
    ).toBe('lettered');
    expect(block.querySelector('[data-slot="hero-figure"] .lit-figure[data-size="hero"]'), 'the hero figure').not.toBeNull();
    expect(block.querySelector('[data-slot="hero-figure"][data-unknown]')?.getAttribute('aria-label'), 'no figure is a dash').toBe(
      'Not available',
    );
    expect(block.querySelector('details.lit-fold [data-part="count"]')?.textContent, 'the fold counts its items').toBe('3');
    expect(block.querySelectorAll('.lit-stack a.lit-stack__card').length, 'the stack: two cards, each a link').toBe(2);

    const tip = block.querySelector<HTMLButtonElement>('[data-testid="kit-tip"]')!;
    const bubble = () => block.querySelector('.lit-tip__bubble');
    const described = document.getElementById(tip.getAttribute('aria-describedby')!);
    expect(described?.textContent, 'the text is the button’s description, with no hover').toContain('in US dollars');
    expect(bubble()).toBeNull();
    await act(async () => tip.focus());
    expect(tip.getAttribute('aria-expanded'), 'focus opens it').toBe('true');
    await act(async () => tip.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(bubble(), 'Escape closes it').toBeNull();
    await act(async () => tip.click());
    expect(bubble()?.textContent, 'a tap opens it').toContain('in US dollars');
    await act(async () => tip.click());
    expect(bubble(), 'a second tap closes it').toBeNull();

    const hide = [...block.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Hide balances')!;
    await act(async () => hide.click());
    const hero = block.querySelector('[data-slot="hero-figure"][data-hidden]');
    expect(hero?.getAttribute('aria-label'), 'hidden, the figure is masked and said so').toBe('Balance hidden');
    expect(hero?.textContent).not.toContain('12,468');
  });
  it('/kit shows the pay parts issue 9563 adds: the money box keeps a decimal string, Max fills it, and a confirmation is announced and closes', async () => {
    await open('/kit');
    const block = host.querySelector('[data-testid="volt-kit"] [data-block="pay-parts"]')!;
    const box = block.querySelector<HTMLElement>('[data-testid="kit-amount"]')!;
    const input = box.querySelector<HTMLInputElement>('input')!;
    expect(input.getAttribute('inputmode'), 'a decimal keyboard, never type=number').toBe('decimal');
    expect(input.type).toBe('text');
    expect(box.querySelector('[data-part="unit"]')?.textContent?.trim(), 'its unit beside it').toBe('USDT');
    expect(document.getElementById(input.getAttribute('aria-describedby')!)?.textContent, 'what is available describes it').toMatch(
      /^Available 9,218\.50 USDT/,
    );
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    const type = (text: string) =>
      act(async () => {
        setValue.call(input, text);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    await type('12.3');
    expect(input.value).toBe('12.3');
    await type('12,3');
    expect(input.value, 'a comma types the decimal point, kept as typed').toBe('12,3');
    expect(input.getAttribute('aria-invalid'), 'and is an amount').toBeNull();
    await type('1,000');
    expect(input.value, 'a comma that could group thousands stays as typed').toBe('1,000');
    expect(box.querySelector('[role="alert"]')?.textContent, 'and is refused, never read as 1').toBe('No thousands separators');
    await type('12.34');
    await type('12.345');
    expect(input.value, 'a decimal past the asset’s cannot be typed: the box keeps what it showed').toBe('12.34');
    expect(input.getAttribute('aria-invalid'), 'and is still that amount').toBeNull();
    await type('12.3.');
    expect(input.value, 'a second mark stays as typed too').toBe('12.3.');
    expect(box.querySelector('[role="alert"]')?.textContent).toBe('One decimal point only');
    await type('12.3');
    expect(input.getAttribute('aria-invalid'), 'fixed, it is an amount again').toBeNull();
    await type('7.');
    await act(async () => {
      input.focus();
      input.blur();
    });
    expect(input.value, 'an unfinished mark is dropped on leaving').toBe('7');
    const paste = new Event('paste', { bubbles: true, cancelable: true }) as Event & { clipboardData: { getData: () => string } };
    paste.clipboardData = { getData: () => '1,234.567 USDT' };
    await act(async () => input.dispatchEvent(paste));
    expect(input.value, 'a paste drops separators and words, cut down to two decimals').toBe('1234.56');
    await act(async () => box.querySelector<HTMLButtonElement>('[data-part="max"]')!.click());
    expect(input.value, 'Max fills in what is available').toBe('9218.50');

    const refused = block.querySelectorAll('.lit-amount')[1]!;
    expect(refused.querySelector('input')?.getAttribute('aria-invalid'), 'a refused amount is marked invalid').toBe('true');
    expect(refused.querySelector('[role="alert"]')?.textContent).toMatch(/^More than your/);

    const handle = block.querySelector('.lit-field-control [data-part="box"]')!;
    expect(handle.querySelector('[data-part="before"][aria-hidden="true"]')?.textContent, 'the handle box shows its @').toBe('@');
    expect(handle.querySelector('button')?.textContent, 'and its Paste key inside it').toBe('Paste');

    const tabs = [...block.querySelectorAll<HTMLButtonElement>('[role="tablist"] [role="tab"]')];
    expect(
      tabs.map((tab) => tab.getAttribute('aria-selected')),
      'one tab chosen',
    ).toEqual(['true', 'false', 'false']);
    await act(async () => tabs[0]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })));
    expect(
      [...block.querySelectorAll('[role="tab"]')].map((tab) => tab.getAttribute('aria-selected')),
      'an arrow key chooses the next tab',
    ).toEqual(['false', 'true', 'false']);
    expect(document.activeElement?.textContent, 'and moves focus to it').toBe('Receive');

    const payee = block.querySelector('[data-testid="kit-payee"]')!;
    expect(payee.querySelector('[data-part="face"]')?.textContent).toBe('M');
    expect(payee.querySelector('[data-part="tick"]'), 'confirmed').not.toBeNull();
    expect(
      [...block.querySelectorAll('.lit-note')].map((n) => n.getAttribute('role')),
      'polite unless it failed',
    ).toEqual(['status', 'status', 'alert']);

    const region = document.querySelector('[data-slot="toast-region"]')!;
    expect(region.getAttribute('aria-live'), 'the polite region is in the page before any toast').toBe('polite');
    expect(region.children).toHaveLength(0);
    await act(async () => block.querySelector<HTMLButtonElement>('[data-kit="show-volt-toast"]')!.click());
    expect(region.querySelector('[data-part="title"]')?.textContent, 'a confirmation arrives in it').toBe('Link copied');
    await act(async () => region.querySelector<HTMLButtonElement>('[data-part="close"]')!.click());
    expect(region.children, 'and its close key closes it').toHaveLength(0);
  });
});
