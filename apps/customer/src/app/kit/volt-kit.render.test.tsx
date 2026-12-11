// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../features/trade/screen/chart/PriceChart', () => ({
  PriceChart: ({ candles, labels }: { candles: readonly unknown[]; labels: { chart: string } }) => (
    <div className="pc-root" role="img" aria-label={labels.chart} data-candles={candles.length} />
  ),
}));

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

describe('the Volt kit page (intafaced issue 9302), with Volt the only look (issue 9315)', () => {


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
