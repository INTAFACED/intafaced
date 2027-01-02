/** "Coins up more than 5%" named no market of its own and led to "My wallet"; on the phone its list held one that was up 4.55%. */
import { expect, it } from 'vitest';
import { movedBy } from './moved-by.ts';

it.each([
  ['coins up more than 5%', { way: 1, than: '5', more: true }],
  ['show me markets up more than 5% today', { way: 1, than: '5', more: true }],
  ['which coins are down at least 2.5% in the last 24 hours', { way: -1, than: '2.5', more: false }],
  ['gained over 10%', { way: 1, than: '10', more: true }],
  ['coins that fell by 3% or more', { way: -1, than: '3', more: false }],
  ['up >5%', { way: 1, than: '5', more: true }],
])('reads "%s" whole', (text, means) => expect(movedBy(text, true)).toEqual(means));
// Catches: an order, an alert, another time or somebody's own result taken for a list of markets.
it.each([
  'btc up 5%',
  'tell me when btc is up more than 5%',
  'am i up more than 5%',
  'long btc stop 5%',
  'coins up 5% this week',
  'up more than 5',
  'up less than 5%',
])('doesn’t take "%s" for the whole of it', (text) => expect(movedBy(text, true)).toBeNull());
