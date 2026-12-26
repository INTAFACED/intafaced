// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Live, Plug } from '../../plug.ts';
import type { Line } from '../../plug/lines.ts';
import type { Answer, PersonHere, PersonOrder, Telling as TellingData } from '../../plug/person.ts';
import { cell } from '../../live/cell.ts';
import { HouseIs } from './kit.tsx';
import { usePushOffer } from './one-line.ts';
import { Telling } from '../you/telling.tsx';

function partial<T>(one: Partial<T>): T;
function partial(one: unknown): unknown {
  return one;
}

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

function makePlug(pushState: TellingData['ways'][number]['state'], onOrder: (o: PersonOrder) => Promise<Answer>): Plug {
  const offered = cell({ is: 'known' as const, value: false, at: 0 });
  const telling: Live<TellingData> = cell({
    is: 'known' as const,
    at: 0,
    value: {
      ways: [
        { way: 'app', state: 'on', to: null, words: 'Always.' },
        { way: 'email', state: 'off', to: null, words: 'Off.' },
        { way: 'push', state: pushState, to: null, words: pushState === 'off' ? 'Off.' : 'Not set up.' },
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
        read: () => partial<ReturnType<Live<T>['read']>>(offered.read() as never),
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
  it('stays hidden when server push is switched off', () => {
    const plug = makePlug('off', async () => ({ result: 'done', words: 'ok' }));
    const { container } = render(
      <HouseIs.Provider value={{ plug, finds: { say: () => {} } }}>
        <OfferHarness plug={plug} />
        <Telling />
      </HouseIs.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.queryByTestId('offer-words')).toBeNull();
    expect(container.textContent).not.toContain('Alerts on this device');
  });

  it('offers once right after Later on an unprotected trade, displays Brave guidance, and never nags twice', async () => {
    const braveWords = 'In Brave, turn on “Use Google services for push messaging” in Settings → Privacy and security, then try again.';
    const plug = makePlug('not set up', async () => ({ result: 'refused', code: 'brave_push_off', words: braveWords }));
    render(
      <HouseIs.Provider value={{ plug, finds: { say: () => {} } }}>
        <OfferHarness plug={plug} />
        <Telling />
      </HouseIs.Provider>,
    );
    expect(screen.getByText('Alerts on this device')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.getByTestId('offer-words').textContent).toContain('bare trade gets dangerous');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Allow alerts' }));
    });
    expect(screen.getByTestId('offer-words').textContent).toBe(braveWords);

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByTestId('offer-words')).toBeNull();

    // A second Later never re-offers.
    fireEvent.click(screen.getByRole('button', { name: 'Later' }));
    expect(screen.queryByTestId('offer-words')).toBeNull();
  });
});
