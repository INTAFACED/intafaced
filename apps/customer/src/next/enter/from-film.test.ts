// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest';
import { hrefOf, visitAt } from '../places';
import { seatAgain, takeFromFilm } from './from-film';

const arrive = (href: string, phone = false) => {
  const at = new URL(href, 'https://app.example'),
    left: string[] = [];
  const film = takeFromFilm(at, (to) => left.push(to), phone);
  return { film, left };
};
const DESK = '/trade/futures';
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
});

// The film's own list. Each opens the place it names; one more there without a line here is a press that leads nowhere.
it.each([
  ['home', '/home', {}],
  ['markets', '/trade', {}],
  ['me', `/login?redirect=${encodeURIComponent(DESK)}`, {}],
  ['trading', DESK, { desk: 'trading' }],
  ['charts', DESK, {}],
  ['focus', DESK, { desk: 'focus' }],
  ['search', DESK, { searches: true }],
  ['account', DESK, { pops: 'account' }],
  ['settings', DESK, { pops: 'settings' }],
  ['desks', DESK, { pops: 'desks' }],
  ['add', DESK, { pops: 'add' }],
  ['order', DESK, { box: 'ticket' }],
  ['positions', DESK, { box: 'positions' }],
  ['orders', DESK, { box: 'orders' }],
  ['history', DESK, { box: 'history' }],
  ['', DESK, {}],
  ['withdraw', DESK, {}],
  ['__proto__', DESK, {}],
  ['constructor', DESK, {}],
] as const)(
  'a press on "%s" in the film leads to %s',
  (place, to, opens: { desk?: string; box?: string; pops?: string; searches?: true }) => {
    for (const from of ['/', DESK, `${DESK}/`]) {
      const { film, left } = arrive(`${from}?from=film&place=${place}&exit=stop&layout=2`);
      expect(left).toEqual([to]);
      expect(film).toMatchObject({ searches: !!opens.searches, seat: { desk: opens.desk ?? 'flow', box: opens.box ?? null } });
      // On the film's own desk its charts stand in their places; any other desk shows what it always does.
      expect(film!.seat.charts.map((c) => `${c.coin} ${c.step}`).join()).toBe(
        opens.desk ? '' : 'BTC 1m,ETH 15m,SOL 1h,HYPE 15m,ZEC 1h,XRP 5m,GOLD 4h',
      );
      expect(film!.seat.take()).toBe(opens.pops ?? null);
      expect(film!.seat.take()).toBeNull();
    }
  },
);

it('a desk that only the film has gives way to the one everybody begins on', () => {
  for (const place of ['charts', 'order'])
    for (const layout of ['1', '3', '', '02', 'flow', '__proto__'])
      expect(arrive(`${DESK}?from=film&place=${place}&layout=${layout}`).film!.seat.desk).toBeNull();
});

// Catches: a link that looks like the film's and brings an order, a market, a stop, a recorded trade or somebody's shared trade along.
it('no order, market or amount comes in with the words of the film', () => {
  const order = 'symbol=ETH-PERP&stop=1&recorded=x&trade=x&side=long&size=500&amount=500&price=1&leverage=50&redirect=/money/move';
  for (const phone of [false, true])
    for (const place of ['order', 'positions', 'me', 'withdraw']) {
      const asked = arrive(`${DESK}?${order}&from=film&place=${place}&layout=2&${order}#take=abc`, phone),
        plain = arrive(`${DESK}?from=film&place=${place}&layout=2`, phone);
      expect(asked.left).toEqual(plain.left);
      expect(JSON.stringify(asked.film)).toBe(JSON.stringify(plain.film));
      if (place !== 'me')
        expect(visitAt(new URL(asked.left[0]!, 'https://app.example'))).toEqual(phone ? { room: 'coin', part: 'BTC' } : { room: 'desk' });
    }
});

it('on a phone it is the page of Bitcoin, never the desk', () => {
  for (const place of ['trading', 'order', 'history', 'search', 'nothing'])
    expect(arrive(`/?from=film&place=${place}`, true).left).toEqual(['/coin/BTC']);
  expect(arrive('/?from=film&place=home', true).left).toEqual(['/home']);
  expect(arrive('/?from=film&place=me', true).left).toEqual([`/login?redirect=${encodeURIComponent('/coin/BTC')}`]);
});

// Catches: anything that changes for people who don't come from there, and an arrival that a reload plays again.
it('everybody else is left alone, and so is whoever loads the page again', () => {
  for (const href of [
    '/',
    DESK,
    `${DESK}?symbol=ETH-PERP&place=order&layout=2`,
    '/?from=mail&place=order',
    '/login?from=film&place=order',
    '/coin/ETH?from=film',
  ])
    expect(arrive(href)).toEqual({ film: null, left: [] });
  const [again] = arrive(`${DESK}?from=film&place=history&layout=2`).left;
  expect(arrive(again!)).toEqual({ film: null, left: [] });
  expect(again).toBe(hrefOf({ room: 'desk' }));
});

// Catches: a reload, or an account made after the film, that puts them before a desk they have never seen; and a seat that stays theirs after they left it.
it('the desk stays the film’s one after a reload, and in this browser for whoever has none of their own', () => {
  expect(seatAgain()).toBeNull();
  const came = arrive(`${DESK}?from=film&place=history&layout=2`).film!.seat;
  expect(came.sits()).toBe(true);
  const again = seatAgain()!;
  expect(again).toMatchObject({ desk: 'flow', box: null });
  expect(again.charts).toEqual(came.charts);
  expect([again.sits(), again.take()]).toEqual([true, null]);

  again.gotUp();
  expect(again.sits()).toBe(false);
  expect(seatAgain()).toMatchObject({ desk: 'flow' });
  expect(seatAgain()!.sits()).toBe(false);

  // Another desk that they pressed in the film stands there for this tab only.
  arrive(`${DESK}?from=film&place=trading&layout=2`);
  expect(seatAgain()).toMatchObject({ desk: 'trading', charts: [] });
  sessionStorage.clear();
  expect(seatAgain()).toMatchObject({ desk: 'flow' });

  for (const store of [localStorage, sessionStorage]) for (const key of Object.keys(store)) store.setItem(key, 'withdraw');
  expect(seatAgain()).toBeNull();
});

// A bookmarked workspace opens on the desk, with no order fields, and survives a refresh in this tab.
it.each(['execution', 'scan', 'portfolio', 'pro'])('opens the %s workspace from a direct link', (layout) => {
  const { film, left } = arrive(DESK + '?from=film&layout=' + layout + '&place=positions&symbol=SOL-PERP&size=100');
  expect(left).toEqual([DESK]);
  expect(film?.seat).toMatchObject({ desk: layout, box: 'positions' });
  expect(film?.seat.take()).toBeNull();
  const again = seatAgain();
  expect(again?.desk).toBe(layout);
  if (layout === 'execution' || layout === 'pro') expect(again?.charts.slice(0, 3).map((c) => c.step)).toEqual(['1m', '15m', '4h']);
});
