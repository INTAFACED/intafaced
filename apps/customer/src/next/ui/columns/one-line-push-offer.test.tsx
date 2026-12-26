// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Live, Plug } from '../../plug.ts';
import type { Line } from '../../plug/lines.ts';
import type { Answer, PersonHere, PersonOrder, Telling as TellingData } from '../../plug/person.ts';
import { cell } from '../../live/cell.ts';
import { HouseIs, type House } from './kit.tsx';
import { usePushOffer } from './one-line.ts';
import { Telling } from '../you/telling.tsx';

const partial = <T,>(one: Partial<T>): T => one as T;

const UNPROTECTED_LINE: Line = {
  id: 'leave:no-stop:BTC-PERP',
  moment: 'leave',
  urgency: 'unprotected',
  words: 'BTC has no stop. Its worst day this year would cost you $687.',
  button: 'Add a stop',
  press: { open: 'stop', market: 'BTC-PERP' },
  stake: '687',
  until: null,
  market: 'BTC-PERP',
};

function makePlug(
  pushState: TellingData['ways'][number]['state'],
  onOrder: (o: PersonOrder) => Promise<Answer>,
  here = pushState === 'on',
): Plug {
  const offered = cell({ is: 'known' as const, value: false, at: 0 });
  const telling: Live<TellingData> = cell({
    is: 'known' as const,
    at: 0,
    value: {
      ways: [
        { way: 'app', state: 'on', to: null, words: 'Always.' },
        { way: 'email', state: 'off', to: null, words: 'Off.' },
        { way: 'push', state: pushState, to: null, words: pushState === 'off' ? 'Off.' : 'Not set up.', here },
        { way: 'sms', state: 'off', to: null, words: 'Off.' },
        { way: 'telegram', state: 'off', to: null, words: 'Off.' },
      ],
      about: [{ id: 'orders', words: 'Orders, stops and low margin', can: ['app'], on: ['app'], always: false }],
    },
  });
  const person = partial<PersonHere>({
    telling,
    can: (what: PersonOrder['do']) => what === 'tell me by' || what === 'tell me about',
    do: vi.fn(onOrder),
    before: () => ({ refused: null, takes: [] }),
    prove: vi.fn(),
    again: vi.fn(),
    over: vi.fn(),
  });
  return partial<Plug>({
    mode: 'test',
    person,
    kept: <T,>(_name: string, _first: T) =>
      partial<Live<T> & { set(next: T): void }>({
        read: () => offered.read() as never,
        watch: (fn: () => void) => offered.watch(fn),
        set: (next: T) => offered.set({ is: 'known', value: Boolean(next), at: Date.now() }),
      }),
  });
}

function OfferHarness({ plug }: { plug: Plug }) {
  const offer = usePushOffer(plug);
  return (
    <div>
      <button type="button" onClick={() => offer.afterLater(UNPROTECTED_LINE)}>
        Later
      </button>
      {offer.open ? (
        <div>
          <p data-testid="offer-words">{offer.words}</p>
          <button type="button" onClick={offer.allow}>
            Allow alerts
          </button>
          <button type="button" onClick={offer.dismiss}>
            Not now
          </button>
        </div>
      ) : null}
    </div>
  );
}

describe('one-time post-Later push offer and account push toggle', () => {
  let root: Root;
  let host: HTMLElement;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    document.body.innerHTML = '<div></div>';
    host = document.body.firstElementChild as HTMLElement;
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  const buttonByText = (text: string): HTMLButtonElement => {
    const found = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === text);
    if (!found) throw new Error(`Button "${text}" not found`);
    return found;
  };

  it('stays hidden when server push is switched off', async () => {
    const plug = makePlug('off', async () => ({ result: 'done', words: 'ok' }));
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <OfferHarness plug={plug} />
          <Telling />
        </HouseIs.Provider>,
      ),
    );
    await act(async () => buttonByText('Later').click());
    expect(host.querySelector('[data-testid="offer-words"]')).toBeNull();
    expect(host.textContent).not.toContain('Alerts on this device');
  });

  it('offers once right after Later on an unprotected trade, displays Brave guidance, and never nags twice', async () => {
    const braveWords =
      'In Brave, turn on “Use Google services for push messaging” in Settings → Privacy and security, click Relaunch, then try again.';
    const plug = makePlug('not set up', async () => ({ result: 'refused', code: 'brave_push_off', words: braveWords }));
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <OfferHarness plug={plug} />
          <Telling />
        </HouseIs.Provider>,
      ),
    );
    expect(host.textContent).toContain('Alerts on this device');

    await act(async () => buttonByText('Later').click());
    expect(host.querySelector('[data-testid="offer-words"]')?.textContent).toContain('bare trade gets dangerous');

    await act(async () => buttonByText('Allow alerts').click());
    expect(host.querySelector('[data-testid="offer-words"]')?.textContent).toBe(braveWords);

    await act(async () => buttonByText('Not now').click());
    expect(host.querySelector('[data-testid="offer-words"]')).toBeNull();

    // A second Later never re-offers.
    await act(async () => buttonByText('Later').click());
    expect(host.querySelector('[data-testid="offer-words"]')).toBeNull();
  });

  it('shows switch off on a second browser when push is verified on another device and switches here instead of deleting it', async () => {
    const orders: PersonOrder[] = [];
    const plug = makePlug(
      'on',
      async (order) => {
        orders.push(order);
        return { result: 'done', words: 'Alerts are on for this device.' };
      },
      false,
    );
    await act(async () =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug })}>
          <Telling />
        </HouseIs.Provider>,
      ),
    );
    expect(host.textContent).toContain('Alerts currently go to another device.');
    const rowBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Alerts on this device'));
    expect(rowBtn).toBeTruthy();
    await act(async () => rowBtn!.click());
    expect(orders).toEqual([{ do: 'tell me by', way: 'push', to: 'this-device' }]);
  });
});
