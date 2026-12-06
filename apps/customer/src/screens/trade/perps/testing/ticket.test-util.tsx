import { act } from 'react';
import { host, labelOf } from './desk-render.test-util';

export const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;

export const button = (name: string) =>
  [...ticket().querySelectorAll<HTMLButtonElement>('button')].find((b) => labelOf(b) === name || b.textContent === name);

export const box = (testId: string) => ticket().querySelector<HTMLInputElement>(`[data-testid="${testId}"]`)!;

export const press = (name: string) => act(() => button(name)!.click());

export const types = () => ticket().querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;

export const chooseType = (name: 'Limit' | 'Market') => {
  act(() => types().querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  act(() => [...types().querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === name)!.click());
};

export const type = (el: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

export const NEW_PARTS = ['perps-ticket-size', 'perps-ticket-price', 'perps-ticket-estimate', 'perps-ticket-clear'];

export const NEW_KEYS = ['Increase size', 'Decrease size', 'Increase price', 'Decrease price', 'Clear'];
