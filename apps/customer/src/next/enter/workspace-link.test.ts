// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest';
import { takeFromFilm } from './from-film';

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

function open(layout: string, { referrer = '', ahead = false, phone = false, place = 'positions' } = {}) {
  const url = new URL(`https://app.example/trade/futures?from=film&layout=${layout}&place=${place}`);
  return takeFromFilm(url, () => {}, phone, { referrer, ahead });
}

// A first click on Scan from a bookmarked Pro desk used to be taken for the end of a double click in the film.
it.each(['execution', 'scan', 'portfolio', 'pro'])('a bookmark opens %s without a film transition', (layout) => {
  expect(open(layout)).toMatchObject({ bookmark: true, seat: { desk: layout, box: 'positions' } });
  expect(open(layout, { referrer: 'https://app.example/film/try/' })?.bookmark).toBe(false);
  expect(open(layout, { ahead: true })?.bookmark).toBe(false);
  expect(open(layout, { phone: true })?.bookmark).toBe(false);
});

it('keeps film gestures with the film even when the browser omits the referrer', () => {
  for (const layout of ['1', '2', '3', '', 'unknown', 'flow']) expect(open(layout)?.bookmark).toBe(false);
  for (const place of ['search', 'settings', 'me', 'home', 'trading', 'focus']) expect(open('pro', { place })?.bookmark).toBe(false);
});
