import { act } from 'react';

const ticket = () => document.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const types = () => ticket().querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;

export function ticketField(label: string): HTMLInputElement {
  const named = [...ticket().querySelectorAll('label')].find((l) => l.textContent?.trim() === label);
  return (named ? document.getElementById(named.htmlFor) : null) as HTMLInputElement;
}

export async function chooseType(name: 'Limit' | 'Market' | 'Ladder' | 'Breakout entry' | 'Touch entry') {
  await act(async () => types().querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  await act(async () => [...types().querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === name)!.click());
}

export const chosenType = () => types().dataset.value;
