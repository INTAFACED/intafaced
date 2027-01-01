import { expect, it } from 'vitest';
import { catchTillLink, rememberLink, scannedWith } from './came-with.ts';

const ORIGIN = 'https://beta.intafaced.com',
  code = 'ABC123123123',
  to = '#to=0x' + 'a1'.repeat(20),
  sale = '/my/till/pay/' + code + to;

// Catches: a bill that a till's phone hands over without the address its shop wrote into it, so that a swapped one would be paid.
it.each([
  ['opened by a phone that was held to the till', ORIGIN + sale],
  ['from a one-time link, paid with an account', ORIGIN + '/my/get-paid/buy-' + code + to],
  ['by a cashier, in the link that the owner gave them', ORIGIN + '/my/till/work-' + code + to],
  ['after signing in first', ORIGIN + '/login?redirect=' + encodeURIComponent(sale)],
])('keeps the seller’s address: %s', (_, href) => {
  rememberLink(code, '');
  catchTillLink(href);
  expect(scannedWith(code)).toBe(to);
});
it('keeps what isn’t an address too, which then pays nobody, and hears nothing in another page', () => {
  catchTillLink(ORIGIN + '/my/till/pay/' + code + '#to=somebody');
  expect(scannedWith(code)).toBe('#to=somebody');
  rememberLink(code, '');
  for (const href of [ORIGIN + '/my/till/pay/' + code, ORIGIN + '/home' + to, ORIGIN + '/login?redirect=%E0%A4%A']) catchTillLink(href);
  expect(scannedWith(code)).toBe('');
});
