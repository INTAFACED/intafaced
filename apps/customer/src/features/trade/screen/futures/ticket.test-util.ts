import { act } from 'react';

const ticket = () => document.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const types = () => ticket().querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;

/** The field a screen reader calls by this name. On a computer the words drawn beside it are shorter. */
export function fieldIn(scope: Element, name: string): HTMLInputElement {
  const drawn = [...scope.querySelectorAll('label')].find((l) => l.textContent?.trim() === name);
  const called = [...scope.querySelectorAll<HTMLInputElement>('input[aria-label]')].find((i) => i.getAttribute('aria-label') === name);
  return (called ?? (drawn ? document.getElementById(drawn.htmlFor) : null)) as HTMLInputElement;
}
export const ticketField = (name: string): HTMLInputElement => fieldIn(ticket(), name);

export async function chooseType(name: 'Limit' | 'Market' | 'Ladder' | 'Breakout entry' | 'Touch entry') {
  const inStrip = [...types().querySelectorAll<HTMLElement>('.sm-switch')].find((o) => o.textContent === name);
  if (inStrip) return act(async () => inStrip.click());
  await act(async () => types().querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  await act(async () => [...types().querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === name)!.click());
}

export const chosenType = () => types().dataset.value;
