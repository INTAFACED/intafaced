// @vitest-environment happy-dom
import '../desk/no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Live, Plug, Position } from '../../plug.ts';
import type { Alerts } from '../../plug/markets.ts';
import type { Line } from '../../plug/lines.ts';
import type { Answer, PersonHere, PersonOrder, Telling as TellingData } from '../../plug/person.ts';
import { whileOpen } from '../../base/tell-here.ts';
import { cell } from '../../live/cell.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { putOff } from '../columns/one-line.ts';
import { Telling } from '../you/telling.tsx';
import { allowOf, askOf, asksAgain, deviceOf, placeStands } from './offer.ts';
import TellHost, { TellInside } from './TellHere.tsx';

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

const UA = {
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15',
  windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  android: 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
};
/** The browser they sit at. What its question is answered with is `says`. */
function device(ua: string, { now = 'default', says = 'granted', home = false }: { now?: string; says?: string; home?: boolean } = {}) {
  const asked = vi.fn(async () => {
    Object.assign(Notification, { permission: says });
    return says;
  });
  vi.stubGlobal(
    'Notification',
    Object.assign(function Notification() {}, { permission: now, requestPermission: asked }),
  );
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('navigator', {
    userAgent: ua,
    platform: '',
    maxTouchPoints: 0,
    standalone: home,
    serviceWorker: { addEventListener() {} },
  });
  return asked;
}

interface Way {
  state?: TellingData['ways'][number]['state'];
  here?: boolean;
  step?: string;
  note?: string;
  others?: number;
  on?: boolean;
  chat?: TellingData['ways'][number]['state'];
}
const tellingOf = ({ state = 'not set up', here = state === 'on', on = state === 'on', chat = 'off', ...extra }: Way): TellingData => ({
  ways: [
    { way: 'app', state: 'on', to: null, words: 'Always.' },
    { way: 'email', state: 'off', to: null, words: 'Off.' },
    { way: 'push', state, to: null, words: state === 'off' ? 'Off.' : 'Not set up.', here, ...extra },
    { way: 'sms', state: 'off', to: null, words: 'Off.' },
    { way: 'telegram', state: chat, to: null, words: 'Off.' },
  ],
  about: (['orders', 'price_alerts'] as const).map((id) => ({
    id,
    words: id,
    can: state === 'on' ? ['app', 'push'] : ['app'],
    on: on ? ['app', 'push'] : ['app'],
    always: false,
  })),
});
const DONE = { result: 'done', words: 'Alerts are on for this device.' } as const;
function makePlug(way: Way = {}, onOrder: (o: PersonOrder) => Promise<Answer> = async () => DONE) {
  const kept = new Map<string, ReturnType<typeof cell<unknown>>>(),
    of = (name: string, first: unknown) => {
      if (!kept.has(name)) kept.set(name, cell<unknown>({ is: 'known', value: first, at: 0 }));
      return kept.get(name)!;
    },
    known = <T,>(value: T) => ({ is: 'known' as const, value, at: 0 }),
    telling = cell(known(tellingOf(way))),
    positions = cell(known<readonly Position[]>([])),
    alerts = cell(known<Alerts>({ list: [], watched: 'always', left: null } as never)),
    orders: PersonOrder[] = [],
    person = partial<PersonHere>({
      telling: telling as Live<TellingData>,
      can: (what: PersonOrder['do']) => what === 'tell me by' || what === 'tell me about',
      do: async (o: PersonOrder) => {
        orders.push(o);
        return onOrder(o);
      },
      before: () => ({ refused: null, takes: [] }),
      prove: vi.fn(),
      again: vi.fn(),
      over: vi.fn(),
    }),
    plug = partial<Plug>({
      mode: 'test',
      person,
      positions: positions as never,
      orders: cell(known([])) as never,
      markets: cell(known([{ id: 'ETH-PERP', base: 'ETH', priceStep: () => '0.1' }])) as never,
      daily: { alerts, asset: () => cell(known({ id: 'ETH' })) } as never,
      kept: <T,>(name: string, first: T) => {
        const one = of(name, first);
        return partial<Live<T> & { set(next: T): void }>({
          read: () => one.read() as never,
          watch: (fn: () => void) => one.watch(fn),
          set: (next: T) => one.set({ is: 'known', value: next, at: 1 }),
        });
      },
    });
  return {
    plug,
    orders,
    asks: () => (kept.get('tell-asks')?.read() as { value: number } | undefined)?.value ?? 0,
    place: () => (kept.get('tell-place')?.read() as { value: unknown } | undefined)?.value ?? null,
    keep: (name: string, value: unknown) => of(name, value).set(known(value)),
    reaches: (next: Way) => telling.set(known(tellingOf(next))),
    trade: (stop: boolean, market = 'ETH-PERP') =>
      positions.set(known([partial<Position>({ market, side: 'long', stop: (stop ? { price: '1' } : null) as never })])),
    alert: (...ids: string[]) =>
      alerts.set(known({ list: ids.map((id) => ({ id, market: 'ETH-PERP', state: 'watching' })), watched: 'always' } as never)),
    rang: (...ids: string[]) =>
      alerts.set(
        known({
          list: ids.map((id) => ({
            id,
            market: 'ETH-PERP',
            price: '3050',
            way: 'up',
            note: null,
            again: false,
            state: 'rang',
            rang: null,
          })),
          watched: 'always',
        } as never),
      ),
  };
}
type Made = ReturnType<typeof makePlug>;

describe('being asked for a way to be told with the app closed', () => {
  let root: Root;
  let host: HTMLElement;
  const go = vi.fn();
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    go.mockReset();
    document.body.innerHTML = '<div></div>';
    host = document.body.firstElementChild as HTMLElement;
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  let drawn = 0;
  const stands = async (one: Made, inside = false): Promise<void> => {
    drawn += 1;
    await act(async () =>
      root.render(
        <HouseIs.Provider key={drawn} value={partial<House>({ plug: one.plug })}>
          <TellHost plug={one.plug} go={go} />
          {inside ? <TellInside plug={one.plug} market="ETH-PERP" /> : null}
          <Telling />
        </HouseIs.Provider>,
      ),
    );
  };
  const later = (ms = 1_000): Promise<unknown> => act(async () => vi.advanceTimersByTimeAsync(ms));
  const bar = (): string | null => host.querySelector('.tellme-bar')?.textContent ?? null;
  const press = async (text: string, where = '.tellme'): Promise<void> => {
    const found = [...host.querySelectorAll<HTMLButtonElement>(`${where} button`)].find((b) => b.textContent === text);
    if (!found) throw new Error(`"${text}" isn’t there: ${host.querySelector('.tellme')?.textContent}`);
    await act(async () => found.click());
    await later(0);
  };

  // Catches: an alert that rang on Home or the phone was gone from the list without a word, with messages off and the app open.
  it('says on Home and the phone what rang while they were there, once, and leaves it to the desk on the desk', async () => {
    device(UA.iphone, { now: 'denied' });
    const one = makePlug();
    one.rang('old');
    await stands(one);
    expect(host.querySelector('.tellme-rang')).toBeNull();
    await act(async () => one.rang('old', 'new'));
    expect(host.querySelector('.tellme-rang p')?.textContent).toBe('Alert · ETH rose to 3,050.0');
    await press('Close', '.tellme-rang');
    await act(async () => one.rang('old', 'new'));
    expect(host.querySelector('.tellme-rang')).toBeNull();
    await act(async () => root.render(<TellHost plug={one.plug} desk go={go} />));
    await act(async () => one.rang('old', 'new', 'third'));
    expect(host.querySelector('.tellme-rang')).toBeNull();
  });

  it('asks after the first trade with a stop, and not for one that stood there already or has none', async () => {
    device(UA.windows);
    const one = makePlug();
    one.trade(true, 'BTC-PERP');
    await stands(one);
    expect(bar()).toBeNull();
    await act(async () => one.trade(false));
    expect(bar()).toBeNull();
    await act(async () => one.trade(true));
    expect(bar()).toContain('Shall we tell you on this PC when your stop closes the trade');
    expect(one.asks()).toBe(1);
  });

  // Catches: somebody who cancels a stop, closes the app and takes the silence for safety, because the settings promised a message for every such trade (#21974).
  it('says which trade without a stop sends a message, and that any other gives no warning', async () => {
    device(UA.iphone, { now: 'granted', home: true });
    await stands(makePlug({ state: 'on' }));
    const said = host.textContent ?? '';
    expect(said).toContain('one with no stop loss that a bad day could liquidate. Other trades with no stop loss trigger no warning.');
    expect(said).not.toMatch(/without protection|always reaches/);
  });

  // Catches: an owner who said no after a price alert and is never asked where a warning is the whole protection, one whose no ends the way to it, and one
  // whose fills are switched off and who is told that warnings are too.
  it('asks once at protected money, whatever they said elsewhere, and a no leaves the button', async () => {
    device(UA.iphone, { home: true });
    const one = makePlug(),
      at = async (): Promise<string> => {
        drawn += 1;
        await act(async () => root.render(<TellInside key={drawn} plug={one.plug} moment="protected" />));
        return host.textContent ?? '';
      };
    one.keep('tell-asks', 2);
    expect(await at()).toContain(
      'You can stop a request only before it takes effect. Shall we tell you on this phone, also with the app closed?',
    );
    await press('Not now');
    expect(host.textContent).toBe('Tell me on this phone');
    expect(await at()).toBe('Tell me on this phone');
    expect(one.asks()).toBe(2);
    await act(async () => one.reaches({ state: 'on', on: false }));
    expect(host.textContent).toBe('');
  });

  it('asks the browser from within the press, sends one real message, and says what to do when nobody sees it', async () => {
    const asked = device(UA.mac),
      one = makePlug();
    await stands(one);
    await act(async () => one.alert('a'));
    await later();
    expect(bar()).toContain('This alert rings only while the app is open. Shall we tell you on this Mac?');
    await press('Yes, tell me');
    expect(asked).toHaveBeenCalledTimes(1);
    expect(one.orders).toEqual([{ do: 'tell me by', way: 'push', to: 'this-device' }]);
    // The list of ways is read again meanwhile. That takes nothing off the screen.
    await act(async () => one.reaches({ state: 'on' }));
    expect(bar()).toContain('“This is how we tell you”');
    await press('I didn’t');
    expect(bar()).toContain('System Settings, then Notifications, then Chrome');
    await press('Send it again');
    expect(one.orders).toHaveLength(2);
    await press('I saw it');
    expect(bar()).toBeNull();
  });

  it('says so when the browser refuses, sends nothing, and asks again on a press', async () => {
    device(UA.windows, { says: 'denied' });
    const one = makePlug();
    await stands(one);
    await act(async () => one.trade(true));
    await press('Yes, tell me');
    expect(bar()).toContain('This browser blocks our notifications. Select the icon left of the address and allow notifications.');
    expect(one.orders).toEqual([]);
    Object.assign(Notification, { permission: 'granted' });
    await press('Try again');
    expect(one.orders).toHaveLength(1);
  });

  it('tells a question that was only closed from a no', async () => {
    device(UA.android, { says: 'default' });
    const one = makePlug();
    await stands(one);
    await act(async () => one.trade(true));
    await press('Yes, tell me');
    expect(bar()).toContain('Nothing was allowed yet');
    expect(one.orders).toEqual([]);
  });

  it('says what our service or the browser answered, and takes the digits when the message came another way', async () => {
    device(UA.windows);
    let answer: Answer = { result: 'refused', code: 'brave_push_off', words: 'In Brave, turn on the push messages.' } as Answer;
    const one = makePlug({}, async (o) => (o.do === 'tell me by' && o.to === '123456' ? DONE : answer));
    await stands(one);
    await act(async () => one.trade(true));
    await press('Yes, tell me');
    expect(bar()).toContain('In Brave, turn on the push messages.');
    answer = { result: 'refused', code: 'push_needs_code', words: 'Type it.' } as Answer;
    await press('Try again');
    expect(bar()).toContain('Our message hasn’t come yet');
    const input = host.querySelector<HTMLInputElement>('.tellme-bar input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, '123456');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press('It came');
    expect(bar()).toContain('“This is how we tell you”');
  });

  it('respects "Not now": nothing at the next trade, once more at the next alert, and then never again', async () => {
    device(UA.windows);
    const one = makePlug();
    await stands(one);
    await act(async () => one.trade(true));
    await press('Not now');
    expect(bar()).toBeNull();
    await act(async () => one.trade(true, 'SOL-PERP'));
    expect(bar()).toBeNull();
    await act(async () => one.alert('a'));
    await later();
    expect(bar()).toContain('This alert rings only while the app is open');
    await press('Not now');
    await act(async () => one.alert('a', 'b'));
    await later();
    expect(bar()).toBeNull();
    expect(one.asks()).toBe(2);
  });

  it('asks inside the alert’s own card and never a second time beside it, and keeps the button there after a no', async () => {
    device(UA.android);
    const one = makePlug();
    await stands(one, true);
    await act(async () => one.alert('a'));
    await later();
    expect(bar()).toBeNull();
    expect(host.querySelector('.tellme')?.textContent).toContain('Shall we tell you on this phone?');
    expect(one.asks()).toBe(1);
    await press('Not now');
    expect(host.querySelector('.tellme')?.textContent).toBe('Tell me on this phone');
  });

  // Catches: the receipt of Walk away and the bar at the foot of the desk that say the same sentence at once (#23383).
  it('says on the desk once that the browser blocks us while a receipt says it, whichever came first', async () => {
    device(UA.windows, { now: 'denied' });
    const draw = (one: Made, receipt: boolean) =>
        act(async () =>
          root.render(
            <>
              <TellHost plug={one.plug} desk go={go} />
              {receipt ? <TellInside plug={one.plug} moment="leave" /> : null}
            </>,
          ),
        ),
      times = () => host.textContent!.split('This browser blocks our notifications').length - 1;
    const before = makePlug();
    await draw(before, false);
    await act(async () => before.trade(true));
    expect(bar()).toContain('This browser blocks our notifications on this PC.');
    await draw(before, true);
    expect([bar(), times()]).toEqual([null, 1]);
    await draw(before, false);
    expect(bar()).toBeNull();

    await act(async () => root.render(null));
    const during = makePlug();
    await draw(during, true);
    await act(async () => during.trade(true));
    expect([bar(), times()]).toEqual([null, 1]);
    await draw(during, false);
    during.keep('tell-asks', 0);
    await act(async () => during.trade(true, 'BTC-PERP'));
    expect(bar()).toContain('This browser blocks our notifications on this PC.');
  });

  it('asks where nothing can be sent, or it reaches them already, nothing at all', async () => {
    device(UA.windows);
    for (const way of [{ state: 'off' }, { state: 'on' }, { state: 'on', others: 1 }] as const) {
      const one = makePlug(way);
      await stands(one);
      await act(async () => one.trade(true));
      expect(bar(), JSON.stringify(way)).toBeNull();
      expect(one.asks()).toBe(0);
    }
  });

  // Catches: the laptop that stays silent because the phone said yes first, and an alert that "rings only while the app is open" while the phone hears it.
  it('asks each device for itself, and says "too" where another one hears already', async () => {
    device(UA.windows);
    const one = makePlug({ state: 'on', here: false, others: 1 });
    await stands(one);
    await act(async () => one.trade(true));
    expect(bar()).toContain('Shall we tell you on this PC too when your stop closes the trade');
    expect(askOf('alert', { system: 'windows', name: 'PC', browser: 'Chrome' }, false, true)).toBe(
      'Shall we tell you on this PC too when this alert rings, also with the app closed?',
    );
  });

  it('asks once right after Later on an unprotected trade, and after no other Later', async () => {
    device(UA.windows);
    const one = makePlug();
    await stands(one);
    await act(async () => putOff({ ...UNPROTECTED_LINE, moment: 'win', urgency: 'win' }));
    expect(bar()).toBeNull();
    await act(async () => putOff(UNPROTECTED_LINE));
    expect(bar()).toContain('if this trade gets into danger');
    await press('Not now');
    await act(async () => putOff(UNPROTECTED_LINE));
    expect(bar()).toBeNull();
  });

  it('shows the two steps on an iPhone, keeps their place, and asks by itself on the home screen', async () => {
    const asked = device(UA.iphone),
      one = makePlug();
    await stands(one);
    await act(async () => one.alert('a'));
    await later();
    await press('Yes, tell me');
    expect(asked).not.toHaveBeenCalled();
    expect(bar()).toMatch(/Press Share.*Press Add to Home Screen.*We keep your place/s);
    expect(host.querySelectorAll('.tellme-bar li svg')).toHaveLength(2);
    expect(one.place()).toMatchObject({ to: { room: 'coin', part: 'ETH' } });
    const kept = one.place();
    await press('Got it');
    expect(bar()).toBeNull();
    await act(async () => root.unmount());

    root = createRoot(host);
    device(UA.iphone, { home: true });
    const there = makePlug();
    await stands(there);
    expect(bar()).toBeNull();
    // It comes from their account a moment after they signed in there.
    await act(async () => there.keep('tell-place', kept));
    expect(bar()).toContain('You are on your home screen now. Shall we tell you on this phone?');
    // Closed without an answer, it asks at the next opening too.
    expect(there.place()).toEqual(kept);
    await press('Yes, tell me');
    expect(there.orders).toHaveLength(1);
    await act(async () => there.reaches({ state: 'on' }));
    expect(go).not.toHaveBeenCalled();
    await press('I saw it');
    expect(go).toHaveBeenCalledWith({ room: 'coin', part: 'ETH' });
    expect([there.place(), bar()]).toEqual([null, null]);
  });

  it('leaves whoever has begun something on the home screen where they are', async () => {
    device(UA.iphone, { home: true });
    const one = makePlug();
    await stands(one);
    await act(async () => one.keep('tell-place', { at: Date.now(), to: { room: 'coin', part: 'ETH' } }));
    expect(bar()).toContain('Shall we tell you on this phone?');
    const was = location.href;
    history.pushState(null, '', '/money');
    await press('Not now');
    expect(go).not.toHaveBeenCalled();
    expect(one.place()).toBeNull();
    history.replaceState(null, '', was);
  });

  it('promises an alert with the app closed only where it gets out of the app', () => {
    expect(whileOpen(makePlug().plug)).toBe('. Notifications only while the app is open');
    expect(whileOpen({})).toBe('. Notifications only while the app is open');
    expect(whileOpen(makePlug({ state: 'on' }).plug)).toBe('');
    expect(whileOpen(makePlug({ state: 'on', here: false }).plug)).toBe('');
    expect(whileOpen(makePlug({ state: 'on', on: false }).plug)).toBe('. Notifications only while the app is open');
    // Their own chat with our bot hears every alert, whatever this device does.
    expect(whileOpen(makePlug({ chat: 'on' }).plug)).toBe('');
    expect(whileOpen(makePlug({ chat: 'not set up' }).plug)).toBe('. Notifications only while the app is open');
  });

  it('turns the alerts on again where only they were switched off', async () => {
    device(UA.windows, { now: 'granted' });
    const one = makePlug({ state: 'on', on: false });
    await stands(one, true);
    await press('Tell me here');
    expect(one.orders).toEqual([{ do: 'tell me about', id: 'price_alerts', way: 'push', on: true }]);
  });

  it('knows a phone, a tablet, a Mac and a PC, and how many times it may ask', () => {
    const name = (userAgent: string, maxTouchPoints = 0) => deviceOf({ navigator: { userAgent, maxTouchPoints } }).name;
    expect([name(UA.iphone), name(UA.android), name(UA.ipad, 5), name(UA.ipad), name(UA.windows)]).toEqual([
      'phone',
      'phone',
      'tablet',
      'Mac',
      'PC',
    ]);
    expect(allowOf(deviceOf({ navigator: { userAgent: UA.iphone } }))).toContain('Open Settings');
    expect([0, 1, 2].map((n) => [asksAgain('trade', n), asksAgain('alert', n)])).toEqual([
      [true, true],
      [false, true],
      [false, false],
    ]);
    const now = Date.now();
    expect(placeStands({ at: now - 86_400_000, to: null }, now)).toBe(true);
    expect(placeStands({ at: now - 30 * 86_400_000, to: null }, now)).toBe(false);
    expect(placeStands(null, now)).toBe(false);
  });

  it('hides nothing of what stands in What we tell you: each device is switched for itself, and an iPhone reads its step there', async () => {
    device(UA.windows);
    const one = makePlug({ state: 'on', here: false, others: 1 });
    await stands(one);
    expect(host.textContent).toContain('Turn them on here too.');
    const row = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Alerts on this device'));
    await act(async () => row!.click());
    expect(one.orders).toEqual([{ do: 'tell me by', way: 'push', to: 'this-device' }]);
    // Of a phone that is lost, it can be ended from here.
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Your other device'))!.click());
    expect(one.orders[1]).toEqual({ do: 'tell me by', way: 'push', to: 'others-off' });

    await stands(makePlug({ state: 'off' }));
    expect(host.textContent).not.toContain('Alerts on this device');

    const step = 'On iPhone, tap Share, then Add to Home Screen, and open the app from there to allow alerts.';
    await stands(makePlug({ step }));
    expect(host.textContent).toContain(step);

    const note = 'After a Brave restart, open INTAFACED once so alerts listen again.';
    await stands(makePlug({ state: 'on', note }));
    expect(host.textContent).toContain(note);
  });
});
