// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { partial } from '@intafaced/service-kit/testing';
import type { CardPart, HeldCard, HeldCards } from '../../../plug/rooms/card.ts';
import { More } from './more.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const Pane = ({ label, children }: { className: string; label: string; children: ReactNode }) => (
  <section aria-label={label}>{children}</section>
);
const paid = (state: HeldCard['purchases'][number]['state']): HeldCard['purchases'][number] => ({
  ...{ id: state, payee: 'Warung', title: 'Coffee', amount: '3.5', state, at: '2027-01-01T10:00:00.000Z' },
});
const card = (name: string, more: Partial<HeldCard>): HeldCard => ({
  ...{
    id: `0x${name.padEnd(64, '0')}`,
    slot: '0x1',
    name,
    state: 'ready',
    limit: '120.5',
    purchases: [],
    createdAt: '2027-01-01T10:00:00.000Z',
  },
  ...more,
});
const view = (cards: HeldCard[]): HeldCards => ({ owner: '0x1', chainId: 1, token: '0x2', guard: '0x3', time: '1', cards });

async function show(cards: HeldCard[], once = vi.fn()) {
  const host = document.createElement('div'),
    root = createRoot(host);
  const moreCards = { read: async () => view(cards), once, end: vi.fn(async () => view([])) };
  const engine = partial<CardPart>({ moreCards, finish: async () => null });
  await act(async () => root.render(<More engine={engine} Pane={Pane} />));
  const press = (name: string) => act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(name))?.click());
  return { host, press, moreCards, end: () => act(async () => root.unmount()) };
}

it('says of each card what it can still do, and that money is on its way only while it is', async () => {
  const { host, end } = await show([
    card('Free', {}),
    card('Missed', { purchases: [paid('missed')] }),
    card('Going', { purchases: [paid('sending')] }),
    card('Done', { state: 'used', purchases: [paid('missed'), paid('paid')] }),
  ]);
  const said = [...host.querySelectorAll('small')].map((one) => one.textContent);
  expect(said).toEqual(['One purchase, up to $120.50', 'One purchase, up to $120.50', 'Paying Warung', 'Used · Warung']);
  await end();
});

// Catches: a second card, because the first answer got lost and the same form was pressed again.
it('the same form pressed again is the same card, and another form another one', async () => {
  const slots: string[] = [];
  let answers = false;
  const once = vi.fn(async ({ slot }: { slot: string }) => {
    slots.push(slot);
    if (!answers) throw new Error('No answer yet.');
    return view([]);
  });
  const { host, press, end } = await show([], once);
  const fill = async () => {
    await press('New single-use card');
    const [name, most] = host.querySelectorAll('input');
    for (const [box, value] of [
      [name, 'Concert'],
      [most, '20'],
    ] as const)
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(box, value);
        box?.dispatchEvent(new Event('input', { bubbles: true }));
      });
  };
  const send = () =>
    act(async () => void host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  await fill();
  await send();
  expect(host.textContent).toContain('No answer yet.');
  answers = true;
  await send();
  expect(host.querySelector('form')).toBeNull();
  await fill();
  await send();
  expect(slots).toHaveLength(3);
  expect(slots[0]).toBe(slots[1]);
  expect(slots[2]).not.toBe(slots[0]);
  expect(once).toHaveBeenCalledWith({ slot: slots[0], name: 'Concert', limit: '20' });
  await end();
});
