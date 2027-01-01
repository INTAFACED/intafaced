/** The person's own largest slippage: it bounds what they send at the market, and never their stop or an order they have read already. TEST figures. */
import { describe, expect, it } from 'vitest';
import type { Draft, Reviewed } from '../../plug';
import { slipsIn, slipTyped, type OwnSlips } from '../../base/slippage';
import type { Orders } from './engine';
import { exchange } from './exchange.testkit';

const BTC = 'BTC-PERP';
const buy: Draft = {
  do: 'open',
  market: BTC,
  side: 'long',
  size: { in: 'base', amount: '0.1' },
  kind: 'market',
  stop: '48000',
  target: 'none',
};
const close = (share = '1'): Draft => ({ do: 'close', market: BTC, share, kind: 'market' });
async function read(tab: Orders, draft: Draft): Promise<Reviewed> {
  const made = await tab.review(draft);
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
/** A desk whose own limits can change while it stands. */
function desk(first: OwnSlips) {
  const x = exchange(),
    own = { now: first };
  return { x, own, tab: x.tab({ slips: () => own.now }) };
}

// TEST exchange: an order at the market may go 0.5% past the best price, a close 10%, and the best prices of BTC are 49,999 and 50,001.
describe('their own largest slippage', () => {
  it('bounds an order and a close at the market, each with its own, and is said', async () => {
    const { x, tab } = desk({ open: '0.001', close: '0.02' });
    const made = await read(tab, buy);
    expect(made.preview).toMatchObject({ worst: '50051', slip: { at: '0.001', own: true } });
    await tab.send(made);
    expect((await read(tab, close())).preview).toMatchObject({ worst: '49000', slip: { at: '0.02', own: true } });
    expect((await read(tab, close('0.5'))).preview).toMatchObject({ worst: '49000' });
    // Both halves of a flip: the close may go further than the new trade, and the further one is said.
    expect((await read(tab, { do: 'flip', market: BTC })).preview).toMatchObject({ worst: '49000', slip: { at: '0.02', own: true } });
    expect(x.state.submits).toBe(1);
  });
  // Catches: a limit that was meant for entries keeping a stop from filling, and so a trade unprotected.
  it('leaves the stop its own', async () => {
    const reach = async (slips: OwnSlips) => (await read(desk(slips).tab, buy)).preview.stopReach;
    const free = await reach({ open: null, close: null });
    expect(free).toBeDefined();
    expect((await reach({ open: '0.0001', close: '0.0001' }))?.price).toBe(free?.price);
  });
  it('never goes past the largest that is taken', async () => {
    const { tab } = desk({ open: '0.3', close: '0.9' });
    expect((await read(tab, buy)).preview).toMatchObject({ worst: '50251', slip: { at: '0.005', own: false } });
  });
  // Catches: a setting changed in another tab loosening an order between its review and its send.
  it('never changes an order that was read', async () => {
    const { x, own, tab } = desk({ open: '0.001', close: null });
    const made = await read(tab, { ...buy, stop: 'none' });
    own.now = { open: null, close: null };
    const atOnce = { market: true, most: '10000' };
    expect(await tab.send(made, undefined, undefined, { stop: new AbortController().signal, left() {}, atOnce })).toMatchObject({
      result: 'accepted',
    });
    expect(x.state.atOnce).toMatchObject([{ price: '50051' }]);
  });
});

it('reads only a share that is one', () => {
  expect(slipsIn({ open: '0.001', close: '0.1' })).toEqual({ open: '0.001', close: '0.1' });
  for (const open of [0.001, '0', '-0.01', '1', 'x', '0.00001', null]) expect([open, slipsIn({ open }).open]).toEqual([open, null]);
  expect(slipsIn('x')).toEqual({ open: null, close: null });
});
it('takes a percentage inside the limit, and says which ones it takes', () => {
  expect(slipTyped('0.2', '0.005')).toEqual({ slip: '0.002' });
  expect(slipTyped('0.5', '0.005')).toEqual({ slip: null });
  expect(slipTyped('', '0.005')).toEqual({ slip: null });
  for (const typed of ['0', '0.51', '0.001', '-1', 'a'])
    expect(slipTyped(typed, '0.005')).toEqual({ no: 'From 0.01% to 0.5%, in steps of 0.01%.' });
});
