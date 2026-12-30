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
const way = (to: Way['to']): Way => ({ asset: 'USDC', from: 'wallet', to, fee: '0', most: '9', takes: null, off: null, legs: 1 }) as never;

// Catches: "network fee" on the way to somebody, over a review that says "Nothing extra".
test('paying somebody by name is free in the picture as in its review, and an address outside costs the network’s fee', async () => {
  for (const named of [true, false]) {
    const box = document.body.appendChild(document.createElement('div')),
      root = createRoot(box),
      plug = {
        money: { ways: live([way('somebody'), way('trading')]), moves: live([]) } as Partial<Money>,
        ...(named ? { pay: { here: live(true) } as Partial<Pay> } : {}),
      } as Plug;
    await act(async () =>
      root.render(
        <HouseIs.Provider value={{ plug, open: () => undefined } as Partial<House> as House}>
          <Routes plan={{ from: 'wallet', to: 'trading' } as Partial<Plan> as Plan} who={null} near={false} pull={null} people={[]} />
        </HouseIs.Provider>,
      ),
    );
    await vi.waitFor(() => expect(box.querySelectorAll('button.r-figs')).toHaveLength(2));
    const [somebody, trading] = [...box.querySelectorAll<HTMLElement>('button.r-figs')];
    expect(somebody?.textContent).toBe(named ? 'free by name' : 'network fee');
    expect(somebody?.getAttribute('aria-label')).toBe(
      named
        ? 'Paying somebody by name is free. To an address it costs only the network’s own fee'
        : 'Sending to somebody costs only the network’s own fee',
    );
    // Its own way into trading does cost it.
    expect(trading?.textContent).toBe('network fee');
    await act(async () => root.unmount());
    box.remove();
  }
});
