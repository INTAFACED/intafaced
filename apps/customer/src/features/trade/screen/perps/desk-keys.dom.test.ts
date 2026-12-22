// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest';
import { boundKey, keyActionOf, sizeKeyOf, type KeyEvent } from './desk-keys';

const focused = (tag: string, type?: string): HTMLElement => {
  const element = document.createElement(tag);
  if (type) element.setAttribute('type', type);
  document.body.append(element);
  element.focus();
  return element;
};
const press = (target: HTMLElement, code: string, shiftKey = false, altKey = false): KeyEvent => ({
  ...{ code, shiftKey, altKey, target },
  ...{ ctrlKey: false, metaKey: false, repeat: false, defaultPrevented: false },
});
afterEach(() => document.body.replaceChildren());

// Catches: Reduce-only ticked or the size slider moved, and the trading keys dead until the trader clicks elsewhere; or a letter typed in a field sent as a trading key.
it('the trading keys work with a checkbox, a slider or a button focused, and never while text is typed', () => {
  const buy = boundKey(undefined, 'buyMarket')!;
  const keysOn = (target: HTMLElement) => [
    keyActionOf(press(target, buy.code, buy.shift, buy.alt), undefined),
    sizeKeyOf(press(target, 'Digit2'), undefined),
  ];
  for (const target of [focused('input', 'checkbox'), focused('input', 'range'), focused('button')])
    expect(keysOn(target), target.outerHTML).toEqual(['buyMarket', 1]);
  for (const target of [focused('input', 'text'), focused('input'), focused('textarea'), focused('select')])
    expect(keysOn(target), target.outerHTML).toEqual([null, null]);
});
