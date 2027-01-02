// @vitest-environment happy-dom
import { act, type ComponentProps, type JSX } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../../base/still.ts';
import type { Plug } from '../../../plug.ts';
import type { Move } from '../../../plug/money.ts';
import type { Pay, PayNow } from '../../../plug/pay.ts';
import type { Pass, PassesPart, PassShop } from '../../../plug/rooms/passes.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { useComing } from '../../pay/acts.ts';
import { choicesFor, sellsSays } from './choose.ts';
import { Buy, One } from './parts.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const grocer: PassShop = {
  id: 'grocer-one',
  name: 'Grocer One',
  about: '',
  min: '10',
  max: '100',
  step: null,
  amounts: ['10', '25', '50', '100'],
};
const books: PassShop = { id: 'station-books', name: 'Station Books', about: '', min: '5', max: '200', step: '0.01', amounts: null };
const pass: Pass = {
  ...{ id: 'p1', shop: 'Grocer One', price: '23.47', face: '25', state: 'paid', used: '0', left: '25' },
  createdAt: '2027-01-01T15:00:00.000Z',
};
async function draw(
  engine: Partial<PassesPart>,
  inside: (engine: PassesPart, to: (at: string) => void) => JSX.Element,
  now: Partial<PayNow> = {},
  more: Partial<Plug> = {},
) {
  const host = document.body.appendChild(document.createElement('div')),
    root = createRoot(host),
    to = vi.fn<(at: string) => void>(),
    part = partial<PassesPart>({ all: still({ is: 'loading' }), shops: async () => [grocer, books], lies: () => null, ...engine }),
    plug = partial<Plug>({
      account: still({ is: 'loading' }),
      positions: still({ is: 'loading' }),
      person: partial<NonNullable<Plug['person']>>({ standing: still({ is: 'unknown', why: '' }) }),
      pay: partial<Pay>({ now: still({ is: 'known', value: partial<PayNow>({ most: '100', off: null, links: false, ...now }), at: 0 }) }),
      ...more,
    });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={partial<ComponentProps<typeof HouseIs.Provider>['value']>({ plug })}>{inside(part, to)}</HouseIs.Provider>,
    ),
  );
  await act(async () => undefined);
  return {
    to,
    text: () => host.textContent ?? '',
    svg: () => host.querySelector('svg path')?.getAttribute('d') ?? null,
    price: (text: string) =>
      act(async () => {
        const input = host.querySelector<HTMLInputElement>('input[aria-label="Price at the till, in dollars"]')!;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }),
    press: (words: string) => act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent?.startsWith(words))!.click()),
    holds: () => host.querySelector<HTMLButtonElement>('.holds')!,
    end: () => act(() => root.unmount()),
  };
}
const form =
  (id: string) =>
  (engine: PassesPart, to: (at: string) => void): JSX.Element => (
    <Buy
      engine={engine}
      id={id}
      to={to}
      bring={() => undefined}
      hold={({ off, go, words }) => (
        <button type="button" className="holds" disabled={off} onClick={go}>
          {words}
        </button>
      )}
    />
  );

it('offers the nearest passes with what is still to pay or what stays, and buys the one that was read', async () => {
  const buy = vi.fn<PassesPart['buy']>().mockResolvedValue(),
    page = await draw({ buy }, form('grocer-one'));
  expect(page.holds().disabled).toBe(true);
  await page.price('23.47');
  for (const words of [
    ...['No pass for exactly $23.47. The nearest:', '$25.00$1.53 stays on the pass', '$10.00$13.47 still to pay at the till'],
    ...['You pay now$25.00', 'FeeNone', 'Stays on the pass$1.53', '$100.00 now, $75.00 after', 'Hold to pay $25.00'],
  ])
    expect(page.text()).toContain(words);
  await page.press('$10.00');
  expect(page.text()).toContain('Still to pay at the till$13.47');
  await act(async () => page.holds().click());
  expect(buy).toHaveBeenCalledWith(expect.any(String), { shop: grocer, price: '23.47', face: '10.00' });
  expect(page.to).toHaveBeenCalledWith(buy.mock.calls[0]![0]);
  await page.end();
});
it('takes the exact price where the shop sells it, and nothing the wallet hasn’t got', async () => {
  const page = await draw({}, form('station-books'));
  await page.price('23.47');
  expect(page.text()).toContain('Hold to pay $23.47');
  expect(page.text()).not.toContain('The nearest');
  await page.price('150');
  expect(page.text()).toContain('Your wallet is $50.00 short.');
  expect(page.text().match(/short/g)).toHaveLength(1);
  expect(page.holds().disabled).toBe(true);
  await page.price('1.005');
  expect(page.holds().disabled).toBe(true);
  await page.end();
});
// Catches: a hold that can only fail, and nobody told why.
it('says before the hold that payments are paused for everybody', async () => {
  const page = await draw({}, form('station-books'), { halted: true });
  await page.price('10');
  expect(page.text()).toContain('Payments are paused for everybody right now.');
  expect(page.holds().disabled).toBe(true);
  await page.end();
});
// Catches: a second pass after a lost answer.
it('tries again under a new number only after a clear no; else it looks the pass up', async () => {
  const buy = vi
      .fn<PassesPart['buy']>()
      .mockRejectedValueOnce(Object.assign(new Error('Nothing was paid.'), { name: 'PassNo' }))
      .mockRejectedValueOnce(new Error('gone')),
    page = await draw({ buy }, form('station-books'));
  await page.price('10');
  await act(async () => page.holds().click());
  expect(page.text()).toContain('Nothing was paid.');
  expect(page.to).not.toHaveBeenCalled();
  await act(async () => page.holds().click());
  const [first, second] = buy.mock.calls.map(([id]) => id);
  expect(second).not.toBe(first);
  expect(page.to).toHaveBeenCalledWith(second);
  await page.end();
});
it('shows the code of a paid pass, and notes what was paid with it', async () => {
  const used = vi.fn<PassesPart['used']>().mockResolvedValue({ ...pass, used: '23.47', left: '1.53' }),
    page = await draw({ look: async () => pass, code: async () => 'SIM0123456789012345', used }, (engine) => (
      <One engine={engine} id="p1" back={() => undefined} />
    ));
  expect(page.text()).toContain('SIM0 1234 5678 9012 345');
  expect(page.svg()).toMatch(/^M10 0h2/);
  await page.press('I paid $23.47 with it');
  expect(used).toHaveBeenCalledWith(pass, '23.47');
  await page.end();
});
it('goes on showing a code it has when nothing answers, and none for a pass that was never made', async () => {
  const gone = async () => Promise.reject(new Error('offline')),
    kept = await draw({ look: gone, code: gone, lies: () => ({ pass, code: 'SIM0123456789012345' }) }, (engine) => (
      <One engine={engine} id="p1" back={() => undefined} />
    ));
  expect(kept.text()).toContain('SIM0 1234 5678 9012 345');
  expect(kept.text()).toContain('No connection.');
  await kept.end();
  const code = vi.fn<PassesPart['code']>(),
    back = await draw({ look: async () => ({ ...pass, state: 'returned', left: '0' }), code }, (engine) => (
      <One engine={engine} id="p1" back={() => undefined} />
    ));
  expect(back.text()).toContain('No pass was made. The money is back in your wallet.');
  expect(code).not.toHaveBeenCalled();
  await back.end();
});
it('says what a shop sells, and puts the nearest pass first', () => {
  expect([sellsSays(grocer), sellsSays(books), sellsSays({ ...books, step: '5' })]).toEqual([
    '$10, $25, $50 or $100',
    'Any amount from $5 to $200',
    '$5 to $200, in steps of $5',
  ]);
  const faces = (price: string) => choicesFor(grocer, price).map(({ face }) => face);
  expect([faces('25'), faces('12'), faces('17.5'), faces('4'), faces('130')]).toEqual([
    ['25.00'],
    ['10.00', '25.00'],
    ['25.00', '10.00'],
    ['10.00'],
    ['100.00'],
  ]);
});
// Catches: "$89.00 is on its way from trading" beside a wallet that has it, and an offer to bring it again while the form still reads the wallet of before.
it('says that money comes only until it lands, asks what there is then, and never offers to bring it twice', async () => {
  const told = <T,>(first: T) => {
      let now = first;
      const hear = new Set<() => void>();
      return {
        read: () => now,
        watch: (f: () => void) => (hear.add(f), () => void hear.delete(f)),
        say: (next: T) => act(async () => ((now = next), hear.forEach((f) => f()))),
      };
    },
    has = (most: string) => ({ is: 'known' as const, value: partial<PayNow>({ most, off: null, links: false }), at: 0 }),
    move = (more: Partial<Move>) => ({
      is: 'known' as const,
      value: [partial<Move>({ id: 'm', asset: 'USDC', state: 'moving', arrives: '89', endedAt: null, ...more })].map(
        (m) => ({ ...m, from: { where: 'trading' }, to: { where: 'wallet' } }) as Move,
      ),
      at: 0,
    }),
    now = told(has('0')),
    moves = told(move({})),
    reread = vi.fn<() => void>(),
    page = await draw(
      {},
      form('grocer-one'),
      {},
      {
        pay: partial<Pay>({ now, reread }),
        money: partial<NonNullable<Plug['money']>>({ moves, ways: still({ is: 'loading' }) }),
      },
    );
  await page.price('100');
  expect(page.text()).toContain('$89.00 is on its way from trading.');
  await moves.say(move({ landed: true }));
  expect(reread).toHaveBeenCalledOnce();
  // What there is was read before it landed: until that is known, it isn't offered a second time.
  expect(page.text()).toContain('is on its way');
  await now.say(has('89'));
  expect(page.text()).toContain('Your wallet is $11.00 short.');
  expect(page.text()).not.toContain('is on its way');
  // The next one: the wallet shows it before Money's own reading or any list does.
  await moves.say(move({ id: 'n', arrives: '11' }));
  expect(page.text()).toContain('$11.00 is on its way from trading.');
  await now.say(has('99.5'));
  expect(page.text()).toContain('$11.00 is on its way from trading.');
  await now.say(has('100'));
  expect(page.text()).toContain('$100.00 now, $0.00 after');
  await page.end();
});
// Catches: a form that draws itself again and again while money comes and nobody can say what the wallet has.
it('stands still while money comes into a wallet that can’t be read', async () => {
  const value = [{ id: 'm', asset: 'USDC', state: 'moving', arrives: '89', from: { where: 'trading' }, to: { where: 'wallet' } } as Move];
  let drawn = 0;
  const Draws = (): JSX.Element => {
      drawn += 1;
      // Enough to tell, and the test ends.
      if (drawn > 50) throw new Error('It never stands still.');
      return <p>{useComing()?.id ?? 'none'}</p>;
    },
    page = await draw(
      {},
      () => <Draws />,
      { most: null },
      { money: partial<NonNullable<Plug['money']>>({ moves: still({ is: 'known', value, at: 0 }) }) },
    );
  expect(page.text()).toBe('m');
  expect(drawn).toBeLessThan(5);
  await page.end();
});
