// @vitest-environment happy-dom
import './no-owner-stacks.testkit.ts';
import { Activity, act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Visit } from '../../base/house.ts';
import { cell } from '../../live/cell.ts';
import type { Account, Fill, Known, Market, Order, Plug, Position, Quote, Who } from '../../plug.ts';
import { useShell } from './core.tsx';

const drawn = vi.hoisted(() => ({ desk: 0 }));
vi.mock('./boxes/Boxes', () => ({
  Bench: ({ children }: { children: ReactNode }) => <>{children}</>,
  Bolder: () => null,
  Desk: () => {
    const shell = useShell();
    drawn.desk++;
    return (
      <div>
        <span data-market={shell.market} />
        <button type="button" data-pick-eth onClick={() => shell.go('desk', 'ETH-PERP')} />
        <button type="button" data-pick-btc onClick={() => shell.go('desk', 'BTC-PERP')} />
      </div>
    );
  },
}));
vi.mock('./boxes/DeskBar', () => ({ DeskBar: () => null }));
vi.mock('./boxes/Rooms', () => ({ Rooms: () => null }));
vi.mock('./Commands', () => ({
  AGAIN: '',
  Commands: () => null,
  useLook: () => ({ look: vi.fn(), busy: false, message: '' }),
  useDeskReader: () => ({ read: () => null, watch: () => () => {} }),
}));
vi.mock('./Workspace', () => ({ KeyGuide: () => null, Keys: () => null, DeskKeys: () => null }));
vi.mock('./after', () => ({ Pulse: () => null }));
vi.mock('./Moved', () => ({ LeftToday: () => null }));
vi.mock('./parts/ActivityNotice', () => ({ ActivityNotice: () => null }));
vi.mock('../glass/wake.ts', () => ({ useWake: () => {} }));

import Desktop from './index.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(fields: Partial<T>) => fields as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', at: 1, value });
const market = (base: string): Market =>
  partial<Market>({
    id: `${base}-PERP`,
    base,
    name: base,
    kind: 'perp',
    open: true,
    group: 'crypto',
    quote: 'USDC',
    priceStep: () => '1',
    sizeStep: '0.0001',
  });

function makePlug(): Plug {
  return partial<Plug>({
    who: cell<Who>(known(partial<Who>({ as: 'person', name: 'Test' }))),
    markets: cell<readonly Market[]>(known([market('BTC'), market('ETH'), market('SOL')])),
    quotes: cell<Readonly<Record<string, Quote>>>(known({})),
    account: cell<Account>(),
    positions: cell<readonly Position[]>(known([])),
    orders: cell<readonly Order[]>(known([])),
    holds: cell(known([])),
    fills: cell<readonly Fill[]>(known([])),
    holdings: cell(known([])),
    watchlist: { ...cell<readonly string[]>(known([])), set: () => {} },
    quote: () => cell<Quote>(),
    book: () => cell(),
    trades: cell(known([])),
    preview: vi.fn(),
    send: vi.fn(),
  });
}

describe('Desk market address sync across watchlist switches and Activity re-entry', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  // Catches: follow() skipping address writes whenever at.market !== place.market, breaking ?symbol= updates on watchlist clicks;
  // AND Activity re-entry with a new ?symbol= calling here() with the prior hidden market before arriving at the new one.
  it('writes ?symbol= on market switch and adopts new at.market on Activity reveal without overwriting it', () => {
    const plug = makePlug();
    const calls: Visit[] = [];
    let currentAt: Visit = { room: 'desk', market: 'BTC-PERP' };

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);

    const renderDesk = (mode: 'visible' | 'hidden', at: Visit) => {
      currentAt = at;
      root.render(
        <Activity mode={mode}>
          <Desktop
            plug={plug}
            version={1}
            at={at}
            here={(next) => {
              calls.push(next);
              currentAt = next;
              renderDesk('visible', next);
            }}
          />
        </Activity>,
      );
    };

    // 1. Open Desk on BTC-PERP.
    act(() => renderDesk('visible', { room: 'desk', market: 'BTC-PERP' }));
    expect(host.querySelector('[data-market]')?.getAttribute('data-market')).toBe('BTC-PERP');
    expect(calls).toEqual([]);

    // 2. Pick ETH-PERP inside Desk (like clicking ETH in the watchlist): must write back via here().
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-pick-eth]')!.click();
    });
    expect(host.querySelector('[data-market]')?.getAttribute('data-market')).toBe('ETH-PERP');
    expect(calls).toEqual([{ room: 'desk', market: 'ETH-PERP' }]);
    expect(currentAt.market).toBe('ETH-PERP');

    // 3. Leave Desk into hidden <Activity>, then re-enter Desk with ?symbol=SOL-PERP:
    //    must adopt SOL-PERP and NEVER write the previous ETH-PERP back to here().
    calls.length = 0;
    act(() => renderDesk('hidden', currentAt));
    act(() => renderDesk('visible', { room: 'desk', market: 'SOL-PERP' }));
    expect(host.querySelector('[data-market]')?.getAttribute('data-market')).toBe('SOL-PERP');
    expect(calls).toEqual([]);

    // 4. Switching from SOL-PERP to BTC-PERP afterwards must again write back via here().
    act(() => {
      host.querySelector<HTMLButtonElement>('[data-pick-btc]')!.click();
    });
    expect(host.querySelector('[data-market]')?.getAttribute('data-market')).toBe('BTC-PERP');
    expect(calls).toEqual([{ room: 'desk', market: 'BTC-PERP' }]);

    act(() => root.unmount());
  });

  // Catches: a new shell at every draw of the workspace. The whole desk, every box of it, was then drawn again at each way here, each window and each notice.
  it('draws its boxes again only when what they show changed', () => {
    const plug = makePlug(),
      host = document.createElement('div'),
      root = createRoot(host);
    document.body.append(host);
    const renderDesk = (at: Visit) => act(() => root.render(<Desktop plug={plug} version={1} at={at} here={() => {}} />));
    renderDesk({ room: 'desk', market: 'BTC-PERP' });
    drawn.desk = 0;

    // Somebody comes back: the address is another object and says the same.
    renderDesk({ room: 'desk', market: 'BTC-PERP' });
    // A window opens over the desk, and goes.
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true })));
    expect(host.querySelector('.workArea')?.hasAttribute('inert')).toBe(true);
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true })));
    expect(host.querySelector('.workArea')?.hasAttribute('inert')).toBe(false);
    expect(drawn.desk).toBe(0);

    // Another market is something to draw.
    renderDesk({ room: 'desk', market: 'SOL-PERP' });
    expect(drawn.desk).toBeGreaterThan(0);
    expect(host.querySelector('[data-market]')?.getAttribute('data-market')).toBe('SOL-PERP');
    act(() => root.unmount());
  });
});
