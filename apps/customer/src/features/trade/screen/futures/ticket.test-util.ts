import { act } from 'react';

const ticket = () => document.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const types = () => ticket().querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;

/** The ticket's field by its visible label; null when the ticket draws no such field. */
export function ticketField(label: string): HTMLInputElement {
  const named = [...ticket().querySelectorAll('label')].find((l) => l.textContent?.trim() === label);
  return (named ? document.getElementById(named.htmlFor) : null) as HTMLInputElement;
}

/** Chooses the order type from the ticket's Order type list, as a person does. */
export async function chooseType(name: 'Limit' | 'Market') {
  await act(async () => types().querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  await act(async () => [...types().querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === name)!.click());
}

export const chosenType = () => types().dataset.value;
