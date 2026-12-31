import { describe, expect, it, vi } from 'vitest';
import type { Draft, Plug, Position } from '../../plug.ts';
import type { Line } from '../../plug/lines.ts';
import { pageAt } from '../columns/trail.ts';
import { pageForLine } from '../columns/one-line.ts';
import {
  DESK_URGENCY_RANK,
  deskStripYieldsToTicket,
  deskTicketWaitsForStrip,
  readDeskTicketClaim,
  runDeskLinePress,
  setDeskTicketClaim,
} from './one-line.tsx';

const NOW = Date.UTC(2026, 11, 26, 14, 0, 0);

const makePlug = (positions: readonly Position[] = []): Plug => {
  const stub: Partial<Plug> = {
    mode: 'test',
    positions: { read: () => ({ is: 'known', value: positions, at: NOW }), watch: () => () => {} },
    markets: { read: () => ({ is: 'known', value: [], at: NOW }), watch: () => () => {} },
    lines: {
      on: true,
      now: { read: () => ({ is: 'known', value: null, at: NOW }), watch: () => () => {} },
      ignore: vi.fn(),
      dismiss: vi.fn(),
    },
  };
  return stub as Plug;
};

describe('desk & home one-line press routing', () => {
  it('always prepares through review/search/rooms on desk and never sends directly', () => {
    const plug = makePlug();
    const shell = { review: vi.fn(), go: vi.fn(), popup: vi.fn() };

    const protect: Draft = { do: 'protect', market: 'BTC-PERP', stop: '87300', target: 'keep' };
    const leaveLine: Line = {
      id: 'leave:BTC-PERP:no-stop',
      moment: 'leave',
      words: 'BTC has no stop. A bad night could cost you $1,140.',
      button: 'Add a stop',
      press: protect,
      stake: '1140',
      until: null,
      market: 'BTC-PERP',
    };
    runDeskLinePress(leaveLine, plug, shell, []);
    expect(shell.review).toHaveBeenCalledWith(protect);

    // When the bare position is open on the desk, pressing "Add a stop" opens the editable stop sheet prefilled with that stop so the person can adjust it before reviewing.
    const openBtc = {
      market: 'BTC-PERP',
      side: 'long',
      size: '0.2',
      entry: '90000',
      mark: '90000',
      value: '18000',
      profit: '0',
      share: '0',
      margin: '1800',
      leverage: '10',
      marginMode: 'cross',
      liquidation: '84300',
      room: '0.0633',
      stop: null,
      target: null,
      guardsRead: 'known',
      paid: null,
      openedAt: NOW - 1000,
    } satisfies Position;
    runDeskLinePress(leaveLine, plug, shell, [openBtc]);
    expect(shell.popup).toHaveBeenCalledWith({ edit: openBtc, stop: '87300' });

    const dayOffer: Line = {
      id: 'day:offer',
      moment: 'day',
      words: 'You’ve lost $250 today with no daily limit. Pause new trades at $500 a day?',
      button: 'Set $500 limit',
      press: { open: 'day-limit', most: '500' },
      stake: '250',
      until: NOW + 3_600_000,
    };
    runDeskLinePress(dayOffer, plug, shell, []);
    expect(shell.popup).toHaveBeenCalledWith('search', 'day limit 500');
    runDeskLinePress({ ...dayOffer, press: { open: 'day-limit', most: '500', from: 'tomorrow' } }, plug, shell, []);
    expect(shell.popup).toHaveBeenLastCalledWith('search', 'day limit 500 from tomorrow');

    const dayReached: Line = {
      id: 'day:reached:2026-12-26',
      moment: 'day',
      words: 'You’ve lost $300 today, your own limit. New trades open again tomorrow.',
      button: 'OK',
      press: null,
      stake: '300',
      until: NOW + 3_600_000,
    };
    runDeskLinePress(dayReached, plug, shell, []);
    expect(plug.lines!.dismiss).toHaveBeenCalledWith(dayReached);

    const winMove: Line = {
      id: 'win:2026-12-26',
      moment: 'win',
      urgency: 'win',
      words: 'You made $900. A third of it can stay safe.',
      button: 'Move $300',
      press: { do: 'move', asset: 'USDC', amount: '300', from: 'trading', to: 'wallet' },
      stake: '300',
      until: null,
    };
    runDeskLinePress(winMove, plug, shell, []);
    expect(shell.go).toHaveBeenCalledWith('money', undefined, 'safe:wallet:300');
    expect(pageAt({ room: 'money', part: 'safe:wallet:300' })).toEqual({
      k: 'suremoney',
      draft: { do: 'move', asset: 'USDC', amount: '300', from: 'trading', to: 'wallet' },
    });
  });

  it('routes Home & Phone button presses to confirmation or stop editor pages', () => {
    const plug = makePlug();
    const protect: Draft = { do: 'protect', market: 'BTC-PERP', stop: '87300', target: 'keep' };
    expect(
      pageForLine(plug, {
        id: 'leave:BTC-PERP:no-stop',
        moment: 'leave',
        words: 'BTC has no stop. A bad night could cost you $1,140.',
        button: 'Add a stop',
        press: protect,
        stake: '1140',
        until: null,
        market: 'BTC-PERP',
      }),
    ).toEqual({ k: 'exit', id: 'BTC', market: 'BTC-PERP', what: 'stop', at: '87300' });

    expect(
      pageForLine(plug, {
        id: 'win:1',
        moment: 'win',
        words: 'You made $900. Move $300 to your safe money?',
        button: 'Move $300',
        press: { do: 'move', asset: 'USDC', amount: '300', from: 'trading', to: 'wallet' },
        stake: '300',
        until: null,
      }),
    ).toEqual({ k: 'suremoney', draft: { do: 'move', asset: 'USDC', amount: '300', from: 'trading', to: 'wallet' } });

    expect(
      pageForLine(plug, {
        id: 'day:offer',
        moment: 'day',
        words: 'Offer',
        button: 'Set $500 limit',
        press: { open: 'day-limit', most: '500' },
        stake: '250',
        until: NOW + 3_600_000,
      }),
    ).toBeNull();
  });

  it('keeps at most one sentence on the desk at a time: ticket silences strip unless strip is strictly more urgent', () => {
    const plug = makePlug();
    const unprotectedStrip: Line = {
      id: 'leave:BTC-PERP:no-stop',
      moment: 'leave',
      urgency: 'unprotected',
      words: 'BTC has no stop. Its worst day this year would cost you $2,050.',
      button: 'Add a stop',
      press: { do: 'protect', market: 'BTC-PERP', stop: '87300', target: 'keep' },
      stake: '2050',
      until: null,
      market: 'BTC-PERP',
    };

    // Order form shows safe-money notice while strip shows unprotected (more urgent) -> order form waits, strip speaks.
    expect(deskTicketWaitsForStrip(unprotectedStrip, DESK_URGENCY_RANK['safe-money'])).toBe(true);
    expect(deskStripYieldsToTicket(unprotectedStrip, Infinity)).toBe(false);

    // Order form shows a forced-close draft warning (more urgent than unprotected strip) -> order form speaks, strip stays silent.
    expect(deskTicketWaitsForStrip(unprotectedStrip, DESK_URGENCY_RANK.forced)).toBe(false);
    setDeskTicketClaim(plug, 'ticket-1', DESK_URGENCY_RANK.forced);
    expect(readDeskTicketClaim(plug)).toBe(DESK_URGENCY_RANK.forced);
    expect(deskStripYieldsToTicket(unprotectedStrip, readDeskTicketClaim(plug))).toBe(true);

    // Clearing the order form claim restores the strip cleanly.
    setDeskTicketClaim(plug, 'ticket-1', null);
    expect(readDeskTicketClaim(plug)).toBe(Infinity);
    expect(deskStripYieldsToTicket(unprotectedStrip, readDeskTicketClaim(plug))).toBe(false);
  });
});
