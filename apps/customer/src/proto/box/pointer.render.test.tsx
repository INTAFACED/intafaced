// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Box } from './Box';
import { setMine } from './mine';
import { getWorld } from './store';
import { closeBox, getUi, openBox, openForm, setQuery } from './ui';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('button hints and the scroll bar', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    vi.stubGlobal('fetch', () => new Promise(() => undefined));
    const w = getWorld();
    w.ready = true;
    w.coins = [{ coin: 'BTC', name: 'Bitcoin', perp: 'BTC-PERP', spot: 'BTC-USDC', last: '100', change: '0.1', volume: '1' }];
    w.cash = { spot: '2500', futures: '1500' };
    w.feeBps = { spot: '10', perp: '5' };
    setMine({ recent: [], words: [], watched: [], pins: [] });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root.render(<Box />));
    act(() => openBox());
    act(() => setQuery('bitcoin'));
    act(() => vi.advanceTimersByTime(2_000));
  });
  afterEach(() => {
    act(() => setQuery(''));
    act(() => closeBox(false));
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const $ = (s: string) => host.ownerDocument.querySelector<HTMLElement>(s)!;
  const hint = () => host.ownerDocument.querySelector<HTMLElement>('[role="tooltip"]');
  let x = 100;
  const move = (el: Element, still = false) =>
    act(() => void el.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: still ? x : (x += 1), clientY: 5 })));
  const pass = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  const doing = () => $('.bx-foot [data-bx="do"]:not([data-actions])');
  const actions = () => $('.bx-foot [data-actions]');

  // Catches: hints at other times than a real Raycast on a Mac shows them: 330 ms first, about 185 ms next, "just open" until 1.0 to 1.1 s after leaving
  it('the first hint waits 315 ms after the last movement, the next 170 ms, and from 1.1 s after leaving it is slow again', () => {
    move(doing());
    pass(150);
    move(doing());
    pass(314);
    expect(hint()).toBeNull();
    pass(1);
    expect(hint()?.textContent).toContain('with Enter');
    move(actions());
    expect(hint()?.dataset.leaving).toBe('true');
    pass(169);
    expect(hint()?.textContent).toContain('with Enter');
    pass(1);
    expect(hint()?.textContent).toContain('Everything you can do with Bitcoin');
    expect(hint()?.dataset.leaving).toBeUndefined();
    move($('#bx-list'));
    pass(310);
    expect(hint()).toBeNull();
    pass(690);
    move(doing());
    pass(170);
    expect(hint()).not.toBeNull();
    move($('#bx-list'));
    pass(1_100);
    move(doing());
    pass(314);
    expect(hint()).toBeNull();
    pass(1);
    expect(hint()).not.toBeNull();
  });

  // Catches: a button that appears under a resting pointer showing its hint
  it('a pointer that did not move shows no hint', () => {
    move($('#bx-list'));
    move(doing(), true);
    pass(1_000);
    expect(hint()).toBeNull();
  });

  // Catches: the hint staying over a click, another window, or a view that has gone
  it('a click, another window and a closed box take the hint away at once', () => {
    const show = () => {
      move($('#bx-list'));
      move(doing());
      pass(315);
      expect(hint()).not.toBeNull();
    };
    show();
    act(() => void doing().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
    expect(hint()).toBeNull();
    pass(1_000);
    show();
    act(() => void window.dispatchEvent(new Event('blur')));
    expect(hint()).toBeNull();
    pass(1_000);
    show();
    act(() => openForm({ form: 'trade', side: 'buy', coin: 'BTC' }));
    expect(hint()).toBeNull();
  });

  // Catches: one Esc closing the hint and clearing the text together
  it('Esc closes only the hint, the next Esc does its usual work', () => {
    const esc = () =>
      act(() => void $('.bx-in input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    move(doing());
    pass(315);
    esc();
    expect(hint()).toBeNull();
    expect(getUi().query).toBe('bitcoin');
    expect(getUi().open).toBe(true);
    esc();
    expect(getUi().query).toBe('');
  });

  // Catches: numbers staying after the key, or standing over a list that scrolls
  it('numbers stand only while the key is held, and hide on scrolling until it is held again', () => {
    act(() => setQuery(''));
    const signs = () => host.ownerDocument.querySelectorAll('.bx-num').length;
    const key = (type: string) =>
      act(() => void $('.bx-in input').dispatchEvent(new KeyboardEvent(type, { key: 'Meta', bubbles: true, metaKey: type === 'keydown' })));
    key('keydown');
    expect(signs()).toBeGreaterThan(0);
    act(() => void $('#bx-list').dispatchEvent(new Event('scroll')));
    pass(1_000);
    expect(signs()).toBe(0);
    key('keyup');
    key('keydown');
    expect(signs()).toBeGreaterThan(0);
    key('keyup');
    expect(signs()).toBe(0);
  });

  // Catches: no bar on a long list, a bar on a short one, or one that leaves while the pointer is on it
  it('the scroll bar shows at once, waits 0.8 s once the list rests, and stays under the pointer', () => {
    const list = $('#bx-list');
    const bar = $('[data-scrollbar]');
    const scroll = () => act(() => void list.dispatchEvent(new Event('scroll')));
    scroll();
    expect(bar.dataset.state).toBe('hidden');
    Object.defineProperty(list, 'clientHeight', { configurable: true, value: 400 });
    Object.defineProperty(list, 'scrollHeight', { configurable: true, value: 1_600 });
    scroll();
    expect(bar.dataset.state).toBe('visible');
    pass(850);
    expect(bar.dataset.state).toBe('visible');
    pass(50);
    expect(bar.dataset.state).toBe('hidden');
    scroll();
    act(() => void bar.dispatchEvent(new PointerEvent('pointerover', { bubbles: true })));
    pass(5_000);
    expect(bar.dataset.state).toBe('visible');
    act(() => void bar.dispatchEvent(new PointerEvent('pointerout', { bubbles: true })));
    pass(800);
    expect(bar.dataset.state).toBe('hidden');
  });

  // Catches: the measured times and sizes being changed by accident
  it('keeps the measured times (the numbers also with Reduce Motion): buttons 0.15 s and 80%, cards 0.1 s, the bar 6 to 11 in 0.18 s after 2 s', () => {
    const css = readFileSync(`${process.cwd()}/src/proto/box/controls.css`, 'utf8')
      .replace(/\/\*.*?\*\//g, '')
      .replace(/\s+/g, ' ');
    for (const part of [
      '--bx-m-card: 100ms; --bx-m-button: 150ms; --bx-m-sign: 150ms; --bx-m-sign-wait: 400ms;',
      '--bx-m-bar-out: 300ms; --bx-m-bar-widen: 180ms; --bx-m-bar-narrow-wait: 2000ms;',
      '--bx-m-hint-in: 100ms; --bx-m-hint-out: 250ms; --bx-m-hint-out-wait: 60ms;',
      '.bx .bx-gl .bx-w { transition: background-color var(--bx-m-card) ease-out; }',
      'background-color var(--bx-m-button) ease-out, opacity var(--bx-m-button) ease-out;',
      ':is(:hover, :active) { transition-duration: var(--bx-m-at-once); }',
      ':active { opacity: 0.8; transform: none; }',
      'animation: bx-num-in var(--bx-m-sign) var(--bx-m-sign-wait) ease-out both !important;',
      'inline-size: 6px;',
      'inline-size: 11px;',
      'opacity var(--bx-m-bar-out) ease-out, inline-size var(--bx-m-bar-widen) var(--bx-m-bar-narrow-wait) ease-out;',
      'animation: bx-tip-in var(--bx-m-hint-in) ease-out;',
      'transition: opacity var(--bx-m-hint-out) var(--bx-m-hint-out-wait) ease-out;',
    ])
      expect(css).toContain(part);
  });
});
