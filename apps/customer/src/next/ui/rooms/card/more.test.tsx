// @vitest-environment happy-dom
import { act, type ComponentProps, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/still.ts';
import type { Plug } from '../../../plug.ts';
import type { PayNow } from '../../../plug/pay.ts';
import type { CardPart, HeldCard, HeldCards } from '../../../plug/rooms/card.ts';
import { SPANISH } from '../../../speech/spanish.ts';
import { ENGLISH, SpeechIs } from '../../../speech/speech.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { afterSays } from '../family.tsx';
import { OnceSays } from '../till/sale.tsx';
import { More } from './more.tsx';

const partial = <T,>(one: Partial<T>): T => one as T;
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const Pane = ({ label, children }: { className: string; label: string; children: ReactNode }) => (
  <section aria-label={label}>{children}</section>
);
const paid = (state: HeldCard['purchases'][number]['state']): HeldCard['purchases'][number] => ({
  ...{ id: state, payee: 'Warung', title: 'Coffee', amount: '3.5', state, at: '2027-01-01T10:00:00.000Z' },
  approved: false,
});
const card = (name: string, more: Partial<HeldCard>): HeldCard => ({
  ...{
    id: `0x${name.padEnd(64, '0')}`,
    slot: '0x1',
    name,
    state: 'ready',
    limit: '120.5',
    left: null,
    sharedWith: null,
    purchases: [],
    createdAt: '2027-01-01T10:00:00.000Z',
  },
  ...more,
});
const view = (cards: HeldCard[]): HeldCards => ({
  owner: '0x1',
  chainId: 1,
  token: '0x2',
  guard: '0x3',
  time: '1',
  cards,
  lent: [],
  asks: [],
  leave: null,
});

const rio = { handle: 'rio', address: '0xa1', changed: null };
async function show(cards: HeldCard[], once = vi.fn(), more: Partial<HeldCards> = {}, shares = false, today?: PayNow['today']) {
  const host = document.createElement('div'),
    root = createRoot(host);
  const moreCards = {
    ...{ read: async () => ({ ...view(cards), ...more }), once, end: vi.fn(async () => view([])), endLeave: vi.fn(async () => view([])) },
    ...{
      find: vi.fn(async () => rio),
      share: vi.fn(async () => view([])),
      answer: vi.fn(async () => view([])),
      signed: vi.fn(() => false),
    },
  };
  const engine = { moreCards, finish: async () => null } as Partial<CardPart> as CardPart;
  const now = still<PayNow>({ is: 'known', value: partial<PayNow>({ today }), at: 0 }),
    plug = partial<Plug>({ pay: partial<NonNullable<Plug['pay']>>({ now }) }),
    house = partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({ plug });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        <More engine={engine} Pane={Pane} shares={shares} />
      </HouseIs.Provider>,
    ),
  );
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
  expect(host.querySelector('h3')?.textContent).toBe('Closed cards');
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

const shared = { sharedWith: 'rio', limit: '20', left: '7.5', frees: '2027-01-02T10:32:00.000Z' } as const;
it('a shared card says who pays with it and what is left, and one press takes it from them', async () => {
  // Catches: a payment that its owner said yes to, read as one that the day's limit should have paid for.
  const purchases = [{ ...paid('paid'), id: 'dear', amount: '50', approved: true }, paid('paid')];
  const { host, press, moreCards, end } = await show([card('Groceries', { ...shared, purchases })], undefined, {
    lent: [{ ...card('Team', { limit: '50', left: '50', purchases }), of: 'ada' }],
  });
  expect([...host.querySelectorAll('small')].map((one) => one.textContent)).toEqual([
    '@rio · $7.50 of $20.00 left',
    '@ada · $50.00 of $50.00 left',
  ]);
  await press('Groceries');
  expect(host.textContent).toContain('any 24 hours');
  expect(host.textContent).toMatch(/Left without askingmore from .*\d.*\$7\.50/);
  expect(host.textContent?.match(/Approved by you/g)).toHaveLength(1);
  await press('Stop @rio');
  expect(moreCards.end).toHaveBeenCalledTimes(1);
  // Whoever was given one can't end it, and isn't offered to.
  await press('Team');
  expect(host.textContent?.match(/Approved by @ada/g)).toHaveLength(1);
  expect([...host.querySelectorAll('button')].some((b) => b.textContent === 'Stop @ada')).toBe(false);
  await end();
});
// Catches: a permission in the wallet that outlives every shared card, and nothing on the page about it.
it('says when the wallet still allows shared cards, and one press takes that away', async () => {
  const over = [card('Groceries', { ...shared, state: 'ended' })];
  const { host, press, moreCards, end } = await show(over, undefined, { stays: { name: 'USDC', version: '2', number: '7' } });
  expect(host.textContent).toContain('Your wallet still allows shared cards to take dollars.');
  await press('Remove permission');
  expect(moreCards.endLeave).toHaveBeenCalledTimes(1);
  await end();
  const without = await show(over);
  expect(without.host.textContent).not.toContain('permission');
  await without.end();
});
// Catches: Search saying "Share a card" and leaving them to look for the button (#22939).
it('opens on the form for whoever came to share one, and shares nothing by itself', async () => {
  const { host, press, moreCards, end } = await show([], undefined, {}, true);
  expect(host.querySelector('input')?.getAttribute('aria-label')).toBe('Who pays with it');
  expect(moreCards.share).not.toHaveBeenCalled();
  await press('Cancel');
  expect(host.querySelector('form')).toBeNull();
  await end();
});
const ask = {
  ...{ id: 'a1', card: '0x1', name: 'Groceries', who: 'rio', payee: 'Warung', title: 'Coffee', amount: '50' },
  ...{ payment: '0x2', to: '0x3', deadline: '1', until: '2027-01-01T10:05:00.000Z', askedAt: '2027-01-01T10:00:00.000Z' },
};
// Catches: a yes offered that the owner's own limit refuses, or taken away from somebody whose yes is counted in it already (#23595).
it('above what their own limit lets go it says so before the yes, and offers only the no', async () => {
  const today = { left: '45', more: { from: Date.parse('2027-01-03T10:00:00.000Z'), amount: '155' } };
  const { host, press, moreCards, end } = await show([card('Groceries', shared)], undefined, { asks: [ask] }, false, today);
  expect(host.textContent).toContain('Your limit lets $45.00 go now.');
  expect(host.textContent).toMatch(/More from .*: \$155\.00\./);
  expect(host.textContent).not.toContain('Hold to pay');
  moreCards.signed.mockReturnValue(true);
  await press('No');
  expect(moreCards.answer).toHaveBeenCalledExactlyOnceWith(ask, false);
  await end();
  // A yes that went out while the page still knew an older limit comes back with the same sentence.
  const late = await show([card('Groceries', shared)], undefined, { asks: [ask] }, false, today);
  late.moreCards.answer.mockRejectedValue(
    new Error('Your limit lets $45.00 go now. ' + /More from .*?\$155\.00\./.exec(late.host.textContent!)![0]),
  );
  await late.press('No');
  expect(late.host.textContent?.match(/Your limit lets/g)).toHaveLength(1);
  await late.end();
  const enough = await show([card('Groceries', shared)], undefined, { asks: [ask] }, false, { ...today, left: '50' });
  expect(enough.host.textContent).toContain('Hold to pay $50.00');
  expect(enough.host.textContent).not.toContain('Your limit');
  await enough.end();
});
// Catches: a yes that is given by a brush of the hand, or a no that needs more than one press.
it('a payment above the limit names who, where and how much, and a no is one press', async () => {
  const { host, press, moreCards, end } = await show([card('Groceries', shared)], undefined, { asks: [ask] });
  expect(host.textContent).toContain('@rio asks for $50.00');
  expect(host.textContent).toContain('Warung · Coffee');
  await press('Hold to pay $50.00');
  expect(moreCards.answer).not.toHaveBeenCalled();
  await press('No');
  expect(moreCards.answer).toHaveBeenCalledExactlyOnceWith(ask, false);
  await end();
});
it('a card is shared only with the person whose name was looked up and read', async () => {
  const { host, press, moreCards, end } = await show([]);
  await press('Share a card');
  const typed = ['@rio', 'Groceries', '20'];
  for (const [i, box] of [...host.querySelectorAll('input')].entries())
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(box, typed[i]);
      box.dispatchEvent(new Event('input', { bubbles: true }));
    });
  await act(async () => void host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
  expect(moreCards.find).toHaveBeenCalledExactlyOnceWith('@rio');
  expect(moreCards.share).not.toHaveBeenCalled();
  expect(host.textContent).toContain('$20.00');
  // A day of the card isn't their own day, so that is read before the yes.
  expect(host.textContent).toContain('any 24 hours');
  await press('Share card');
  expect(moreCards.share).toHaveBeenCalledExactlyOnceWith({
    slot: expect.stringMatching(/^0x[0-9a-f]{64}$/),
    name: 'Groceries',
    limit: '20',
    to: rio,
  });
  await end();
});

// Catches: the wallet's money beside a single-use card, read as what that card can still pay.
it.each([
  ['English', ENGLISH, 'Limit $12.50 · Closes after this payment', 'Your wallet: $299.00 now, $289.60 after'],
  ['Spanish', SPANISH, 'Límite US$ 12,50 · Se cierra con este pago', 'Tu billetera: US$ 299,00 ahora, US$ 289,60 después'],
] as const)(
  'at the till a card says its own limit and that it closes, and the balance is the wallet’s: %s',
  async (_, speech, own, wallet) => {
    const host = document.createElement('div'),
      root = createRoot(host);
    const once = { id: '0x1', tail: '00AB', wallet: true, once: true, upTo: '12.5' };
    await act(async () =>
      root.render(
        <SpeechIs value={speech}>
          <OnceSays card={once} wallet={afterSays('299', '9.4', speech).words} />
        </SpeechIs>,
      ),
    );
    expect([...host.querySelectorAll('small')].map((one) => one.textContent?.replaceAll('\u00a0', ' '))).toEqual([own, wallet]);
    await act(async () => root.unmount());
  },
);
