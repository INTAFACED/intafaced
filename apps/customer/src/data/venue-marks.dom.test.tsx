// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  streamedMarksDown,
  tellStreamedMarks,
  tellVenueMarks,
  useMarksOldSince,
  useMarksStreaming,
  useVenueMark,
  useVenueMarks,
  venueMarksUnread,
  type VenueMarks,
} from './venue-marks';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const shown = { btc: '', again: '', eth: '', drawn: { btc: 0, eth: 0 } };
const Btc = () => {
  shown.btc = useVenueMark('BTC-PERP', 'read') ?? 'none';
  shown.drawn.btc += 1;
  return null;
};
const Again = () => {
  shown.again = useVenueMark('BTC-PERP') ?? 'none';
  return null;
};
const Eth = () => {
  shown.eth = useVenueMark('ETH-PERP') ?? 'none';
  shown.drawn.eth += 1;
  return null;
};
const Age = () => {
  const old = useMarksOldSince();
  return <p>{`${useMarksStreaming() ? 'live' : 'read'} ${old ?? 'fresh'}`}</p>;
};

let root: ReturnType<typeof createRoot>;
let box: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000 });
  box = document.createElement('div');
  root = createRoot(box);
  act(() => root.render([<Btc key="a" />, <Again key="b" />, <Eth key="c" />, <Age key="d" />]));
});
afterEach(() => {
  act(() => {
    tellVenueMarks(null);
    root.unmount();
  });
  vi.useRealTimers();
});
const marks = (...pairs: [string, string][]) => new Map(pairs);
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

// Catches: two parts of the desk with two prices for one market, a slow listing read putting an older price back over the stream's, and an hour-old price that still reads as now; each is a matter of order and time, which no type or schema holds.
it('every reader of a market draws one mark, the stream beats a later listing read, and a stopped price says since when', () => {
  act(() => tellVenueMarks({ 'BTC-PERP': '100', 'ETH-PERP': '5' }));
  expect([shown.btc, shown.again, shown.eth, box.textContent]).toEqual(['100', '100', '5', 'read fresh']);

  act(() => tellStreamedMarks({ whole: true, marks: marks(['BTC-PERP', '101'], ['ETH-PERP', '5']), at: 1_000 }));
  pass(200);
  const { eth } = shown.drawn;
  act(() => tellStreamedMarks({ whole: false, marks: marks(['BTC-PERP', '102']), at: 1_200 }));
  pass(200);
  act(() => tellVenueMarks({ 'BTC-PERP': '99', 'ETH-PERP': '4', 'NEW-PERP': '1' }));
  expect([shown.btc, shown.again, shown.eth, box.textContent]).toEqual(['102', '102', '5', 'live fresh']);
  expect(shown.drawn.eth).toBe(eth);

  act(streamedMarksDown);
  act(venueMarksUnread);
  expect([shown.btc, box.textContent]).toEqual(['102', 'read 1200']);
  act(() => tellStreamedMarks({ whole: true, marks: marks(['BTC-PERP', '110']), at: 9_000 }));
  pass(200);
  expect([shown.btc, shown.again, shown.eth, box.textContent]).toEqual(['110', '110', 'none', 'live fresh']);
  act(venueMarksUnread);
  expect(box.textContent).toBe('live fresh');
  pass(20_000);
  expect([shown.btc, box.textContent]).toEqual(['110', 'read 9000']);
});

it('flushes a mark change inside the 5 s list throttle even when only identical frames follow', () => {
  let listSnapshot: VenueMarks | null = null;
  function ListProbe() {
    listSnapshot = useVenueMarks();
    return null;
  }
  act(() => root.render(<ListProbe />));
  act(() => tellStreamedMarks({ whole: true, marks: marks(['BTC-PERP', '100']), at: 1_000 }));
  pass(200);
  expect(listSnapshot?.['BTC-PERP']).toBe('100');

  act(() => tellStreamedMarks({ whole: false, marks: marks(['BTC-PERP', '105']), at: 2_000 }));
  pass(200);
  expect(listSnapshot?.['BTC-PERP']).toBe('100');

  // Identical frames arrive, then stream goes quiet: the 5 s timer still flushes 105 to list readers.
  act(() => tellStreamedMarks({ whole: false, marks: marks(['BTC-PERP', '105']), at: 3_000 }));
  pass(5_200);
  expect(listSnapshot?.['BTC-PERP']).toBe('105');
});
