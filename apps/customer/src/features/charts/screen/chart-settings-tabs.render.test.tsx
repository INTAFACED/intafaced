// @vitest-environment happy-dom
// The chart settings' sections are a WAI-ARIA tab list: the arrows, Home and End choose the section they reach and show
// its panel, and only the chosen section’s tab is in the Tab order.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ChartSettingsDialog } from './ChartSettings';
import { DEFAULT_CHART_SETTINGS } from './chart-settings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const tabs = () => [...document.querySelectorAll<HTMLElement>('[role="tablist"] [role="tab"]')];
const press = (key: string) =>
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
/** The focused section, once its tab is the one selected and the only one in the Tab order, and its panel is shown. */
const chosen = () => {
  const at = tabs().findIndex((tab) => tab === document.activeElement);
  expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual(tabs().map((_, i) => String(i === at)));
  expect(tabs().map((tab) => tab.tabIndex)).toEqual(tabs().map((_, i) => (i === at ? 0 : -1)));
  const section = tabs()[at]?.id.replace('cw-settings-tab-', '');
  expect(document.querySelector('[role="tabpanel"]')!.getAttribute('data-section')).toBe(section);
  return section;
};

describe('the chart settings sections', () => {
  it('Down, Up, Home and End move between the sections, and only the chosen one is a Tab stop', () => {
    act(() =>
      root.render(
        <ChartSettingsDialog
          open
          onOpenChange={() => undefined}
          settings={DEFAULT_CHART_SETTINGS}
          onChange={() => undefined}
          symbol="BTC-USDC"
          tick="0.1"
        />,
      ),
    );
    act(() => tabs()[0]!.focus());
    expect(chosen()).toBe('symbol');
    press('ArrowDown');
    expect(chosen()).toBe('status');
    press('ArrowRight');
    expect(chosen()).toBe('scales');
    press('ArrowUp');
    expect(chosen()).toBe('status');
    press('End');
    expect(chosen()).toBe('alerts');
    press('ArrowDown');
    expect(chosen()).toBe('symbol');
    press('ArrowLeft');
    expect(chosen()).toBe('alerts');
    press('Home');
    expect(chosen()).toBe('symbol');
  });
});
