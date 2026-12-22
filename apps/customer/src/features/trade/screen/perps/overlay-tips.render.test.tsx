// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { savePreferences } from '../../../../shared/preferences';
import { DeskSettingsProvider, type DeskSettingsValue } from './desk-settings';
import { DeskTips, tipPlace } from './overlay-tips';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const box = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  width,
  height,
  right: left + width,
  bottom: top + height,
});
const ROOM = { width: 1440, height: 900 };
const TIP = { width: 200, height: 30 };

describe('where a tip stands', () => {
  it('sits under its control, on its middle, and never over it', () => {
    const at = tipPlace(box(600, 100, 40, 28), TIP, ROOM, null);
    expect(at).toEqual({ x: 520, y: 134 });
  });

  it('goes over a control at the window’s foot, and stays inside the window beside either edge', () => {
    const foot = tipPlace(box(600, 866, 40, 28), TIP, ROOM, null);
    expect(foot.y + TIP.height).toBeLessThanOrEqual(866);
    expect(tipPlace(box(1410, 10, 28, 28), TIP, ROOM, null).x + TIP.width).toBeLessThanOrEqual(ROOM.width);
    expect(tipPlace(box(0, 10, 28, 28), TIP, ROOM, null).x).toBeGreaterThanOrEqual(0);
  });

  it('stands beside a menu’s item, so the next item stays readable, on whichever side has room', () => {
    expect(tipPlace(box(100, 200, 300, 32), TIP, ROOM, null, true)).toEqual({ x: 406, y: 201 });
    expect(tipPlace(box(1130, 200, 300, 32), TIP, ROOM, null, true)).toEqual({ x: 924, y: 201 });
  });

  it('follows the pointer along a wide row, so it is where the eye is', () => {
    expect(tipPlace(box(0, 200, 1400, 32), TIP, ROOM, { x: 1000, y: 210 }).x).toBe(900);
  });
});

describe('the desk’s tips', () => {
  let host: HTMLDivElement;
  let root: Root;
  const held: DeskSettingsValue = { keys: { bound: { flatten: { code: 'KeyX', shift: false, alt: false } } } };

  const draw = (controls: React.ReactNode) =>
    act(() =>
      root.render(
        <DeskSettingsProvider value={{ record: { status: 'ready', value: held }, change: async () => ({ ok: true }) }}>
          <div className="pd">
            {controls}
            <DeskTips />
          </div>
        </DeskSettingsProvider>,
      ),
    );
  const at = (id: string) => host.querySelector<HTMLElement>(`#${id}`)!;
  const tip = () => host.querySelector<HTMLElement>('[data-testid="desk-tip"]');
  const over = (el: Element, pointerType = 'mouse') =>
    act(() => void el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType, clientX: 5, clientY: 5 })));
  const rest = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-12-01T00:00:00Z') });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    savePreferences({ deskKeys: true });
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
  });

  it('says a control’s own words with the key a person set for it, and takes the browser’s own tooltip away meanwhile', () => {
    draw(
      <button id="a" title="Close everything" data-desk-key="flatten">
        Flatten
      </button>,
    );
    over(at('a'));
    expect(tip(), 'not while passing by').toBeNull();
    expect(at('a').getAttribute('title')).toBe('');
    rest(500);
    expect(tip()!.querySelector('.lo-tip-words')!.textContent).toBe('Close everything');
    expect([...tip()!.querySelectorAll('kbd')].map((one) => one.textContent)).toEqual(['X']);
    over(document.body);
    expect(tip()).toBeNull();
    expect(at('a').getAttribute('title')).toBe('Close everything');
  });

  it('with the desk keys off, shows no key; a control with only a key then has nothing to say', () => {
    savePreferences({ deskKeys: false });
    draw(
      <>
        <button id="a" title="Close everything" data-desk-key="flatten">
          Flatten
        </button>
        <button id="b" data-desk-key="buyMarket">
          Buy
        </button>
      </>,
    );
    over(at('a'));
    rest(500);
    expect(tip()!.querySelectorAll('kbd')).toHaveLength(0);
    over(at('b'));
    rest(500);
    expect(tip()).toBeNull();
  });

  it('a tab shows its fixed key beside its whole name, and nothing while the desk keys are off', () => {
    const tab = (
      <button id="a" title="Scalping" data-tip-keys="Alt 1">
        Scalping
      </button>
    );
    draw(tab);
    over(at('a'));
    rest(500);
    expect([...tip()!.querySelectorAll('kbd')].map((one) => one.textContent)).toEqual(['Alt', '1']);
    over(document.body);
    act(() => savePreferences({ deskKeys: false }));
    over(at('a'));
    rest(500);
    expect(tip()).toBeNull();
  });

  it('a control named only by its title keeps that name while the pointer is on it', () => {
    draw(<button id="a" title="Hide the account’s figures" />);
    over(at('a'));
    expect(at('a').getAttribute('aria-label')).toBe('Hide the account’s figures');
    over(document.body);
    expect(at('a').hasAttribute('aria-label')).toBe(false);
  });

  it('a reason that is withdrawn while the pointer rests on it is gone, not shown again', async () => {
    const flatten = (why?: string) => (
      <button id="a" title={why}>
        Flatten
      </button>
    );
    draw(flatten('No position to flatten'));
    over(at('a'));
    rest(500);
    expect(tip()).not.toBeNull();
    draw(flatten());
    await act(async () => void (await vi.advanceTimersByTimeAsync(10)));
    expect(tip()).toBeNull();
    over(document.body);
    expect(at('a').hasAttribute('title')).toBe(false);
  });

  it('stays away from an open menu’s key, from touch, and from words already whole on screen', () => {
    draw(
      <>
        <button id="a" title="Alerts" aria-expanded="true" />
        <span id="b" title="Bitcoin">
          Bitcoin
        </span>
        <button id="c" title="Alerts" />
      </>,
    );
    for (const id of ['a', 'b']) {
      over(at(id));
      rest(600);
      expect(tip(), id).toBeNull();
    }
    over(at('c'), 'touch');
    rest(600);
    expect(tip()).toBeNull();
  });

  it('a press or a key takes it away', () => {
    draw(<button id="a" title="Alerts" />);
    for (const gone of [new Event('pointerdown', { bubbles: true }), new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })]) {
      over(document.body);
      over(at('a'));
      rest(600);
      expect(tip()).not.toBeNull();
      act(() => void at('a').dispatchEvent(gone));
      expect(tip()).toBeNull();
    }
  });
});
