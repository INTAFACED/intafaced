// @vitest-environment happy-dom
/** What the picture of the Money room says a way costs. TEST ways, on lines that are laid by hand because nothing has a size here. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import type { Known, Live, Plug } from '../../plug.ts';
import type { Money, Way } from '../../plug/money.ts';
import type { Pay } from '../../plug/pay.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import type { Lines, Track } from './money-lines.ts';
import type { Plan } from './money-form.tsx';
import { Routes } from './money-routes.tsx';

const track = (from: Track['from'], to: Track['to']): Track => {
  const at = { x: 0, y: 0, w: 90 };
  return {
    id: `${from}>${to}`,
    from,
    to,
    d: 'M0 0V9',
    start: [0, 0],
    tips: [],
    over: at,
    under: at,
    says: { ...at, side: 'here' },
  } as never;
};
vi.mock('./money-lines.ts', async (real) => ({
  ...(await real<object>()),
  marks: () => '',
  lay: (): Lines =>
    ({
      w: 9,
      h: 9,
      hair: 1,
      tracks: [track('wallet', 'somebody'), track('wallet', 'trading')].map((t) => ({ ...t, tips: [tip] })),
    }) as never,
}));
const tip = { d: 'M0 0V9', at: [0, 9], to: [0, 1], who: null };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const live = <T,>(value: T): Live<T> => {
  const now: Known<T> = { is: 'known', value, at: 0 };
  return { read: () => now, watch: () => () => undefined };
};
const way = (to: Way['to'], some: object = {}): Way =>
  ({ asset: 'USDC', from: 'wallet', to, fee: '0', most: '9', takes: null, off: null, legs: 1, ...some }) as never;

async function picture(
  ways: readonly Way[],
  named: boolean,
  opened: (page: unknown) => void = () => undefined,
): Promise<readonly (readonly [string | null, string | null])[]> {
  const box = document.body.appendChild(document.createElement('div')),
    root = createRoot(box),
    plug = {
      money: { ways: live(ways), moves: live([]) } as Partial<Money>,
      ...(named ? { pay: { here: live(true) } as Partial<Pay> } : {}),
    } as Plug;
  await act(async () =>
    root.render(
      <HouseIs.Provider
        value={{ plug, open: (...all: unknown[]) => opened(all.find((x) => typeof x === 'object')) } as Partial<House> as House}
      >
        <Routes plan={{ from: 'wallet', to: 'trading' } as Partial<Plan> as Plan} who={null} near={false} pull={null} people={[]} />
      </HouseIs.Provider>,
    ),
  );
  await vi.waitFor(() => expect(box.querySelectorAll('button.r-figs')).toHaveLength(2));
  const says = [...box.querySelectorAll('button.r-figs')].map((b) => [b.textContent, b.getAttribute('aria-label')] as const);
  await act(async () => box.querySelector<HTMLElement>('button.r-figs')!.click());
  await act(async () => root.unmount());
  box.remove();
  return says;
}
const BY_NAME = ['free by name', 'Paying somebody by name is free. To an address it costs only the network’s own fee'];

// Catches: "network fee" on the way to somebody, over a review that says "Nothing extra".
test('paying somebody by name is free in the picture as in its review, and an address outside costs the network’s fee', async () => {
  const ways = [way('somebody'), way('trading')];
  // Its own way into trading does cost it.
  expect(await picture(ways, true)).toEqual([BY_NAME, ['network fee', expect.any(String)]]);
  expect(await picture(ways, false)).toEqual([
    ['network fee', 'Sending to somebody costs only the network’s own fee'],
    ['network fee', expect.any(String)],
  ]);
});
// Catches: "closed" on the way to people for whoever has dollars and none of the network's own coin, who can pay by name all the same.
test('the way to people is open without the network’s own coin, and stays shut to addresses alone', async () => {
  const off = { off: { words: 'TEST no coin for the network' } },
    ways = [way('somebody', off), way('trading', off)];
  expect(await picture(ways, true)).toEqual([BY_NAME, ['closed', 'TEST no coin for the network']]);
  expect((await picture(ways, false)).map(([figure]) => figure)).toEqual(['closed', 'closed']);
});
// Catches: a press on "free by name" that opens the form for an address, which asks for the network's own coin first (#20463).
test('the way that says "free by name" leads to paying by name, and without it to an address', async () => {
  const opened: unknown[] = [];
  await picture([way('somebody'), way('trading')], true, (page) => opened.push(page));
  await picture([way('somebody'), way('trading')], false, (page) => opened.push(page));
  expect(opened).toEqual([{ k: 'pay' }, { k: 'people' }]);
});
