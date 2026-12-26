import { describe, expect, it } from 'vitest';
import type { Line } from '../../plug/lines.ts';
import type { Way } from '../../plug/markets.ts';
import { EMPTY_NOTICE_MEMORY, OFF_SCREEN_SERVER_GAPS, noticesAllowed, planUrgentNotice } from './urgent-notice.ts';

const NOW = Date.UTC(2026, 11, 26, 16, 0, 0);

const lineOf = (over: Partial<Line> & Pick<Line, 'id' | 'moment'>): Line => ({
  words: 'BTC has no stop. A bad night could cost you $1,140.',
  button: 'Add a stop',
  press: { do: 'protect', market: 'BTC-PERP', stop: '87000', target: 'keep' },
  stake: '1140',
  until: null,
  market: 'BTC-PERP',
  ...over,
});

const PUSH_ON: readonly Way[] = [
  { id: 'here', state: 'on', words: 'In the app.' },
  { id: 'push', state: 'on', words: 'On your devices.' },
];

const PUSH_OFF: readonly Way[] = [
  { id: 'here', state: 'on', words: 'In the app.' },
  { id: 'push', state: 'off', words: 'Not on your devices.' },
];

describe('urgent off-screen notices', () => {
  it('checks both user notice opt-in and browser permission', () => {
    expect(noticesAllowed(PUSH_ON, 'granted')).toBe(true);
    expect(noticesAllowed(PUSH_ON, 'default')).toBe(false);
    expect(noticesAllowed(PUSH_ON, 'denied')).toBe(false);
    expect(noticesAllowed(PUSH_ON, 'unsupported')).toBe(false);
    expect(noticesAllowed(PUSH_OFF, 'granted')).toBe(false);
    expect(noticesAllowed([], 'granted')).toBe(false);
  });

  it('fires ONLY for forced close near and unprotected trade, never for day/start/loss/win or trade pushes', () => {
    const forced = lineOf({
      id: 'open:SOL-PERP',
      moment: 'open',
      urgency: 'forced',
      words: 'An 8% drop would close both trades. Sell a third of SOL?',
      button: 'Sell a third',
      press: { do: 'close', market: 'SOL-PERP', share: '0.33', kind: 'market' },
    });
    const unprotected = lineOf({ id: 'leave:BTC-PERP:no-stop', moment: 'leave', urgency: 'unprotected' });
    const day = lineOf({ id: 'day:reached:2026-12-26', moment: 'day', button: 'OK', press: null });
    const win = lineOf({
      id: 'win:1',
      moment: 'win',
      press: { do: 'move', asset: 'USDC', amount: '300', from: 'trading', to: 'wallet' },
    });
    const start = lineOf({ id: 'start:1', moment: 'start', press: { open: 'safe-money' } });
    const loss = lineOf({ id: 'loss:1', moment: 'loss', press: { open: 'dismiss' } });
    // Even if mis-tagged with urgency:'forced', opening a trade MUST NEVER fire an off-screen push.
    const sneakyTradePush = lineOf({
      id: 'open:bad',
      moment: 'open',
      urgency: 'forced',
      press: {
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'quote', amount: '100' },
        kind: 'market',
        stop: 'none',
        target: 'none',
      },
    });

    const ok = { now: NOW, allowed: true, hidden: true };
    const pForced = planUrgentNotice(forced, EMPTY_NOTICE_MEMORY, ok);
    expect(pForced.send).toBe(true);
    if (pForced.send) expect(pForced.notice.title).toBe('Forced close is near');

    const pUnprot = planUrgentNotice(unprotected, EMPTY_NOTICE_MEMORY, ok);
    expect(pUnprot.send).toBe(true);
    if (pUnprot.send) expect(pUnprot.notice.title).toBe('Open trade has no protection');

    expect(planUrgentNotice(day, EMPTY_NOTICE_MEMORY, ok).send).toBe(false);
    expect(planUrgentNotice(win, EMPTY_NOTICE_MEMORY, ok).send).toBe(false);
    expect(planUrgentNotice(start, EMPTY_NOTICE_MEMORY, ok).send).toBe(false);
    expect(planUrgentNotice(loss, EMPTY_NOTICE_MEMORY, ok).send).toBe(false);
    expect(planUrgentNotice(sneakyTradePush, EMPTY_NOTICE_MEMORY, ok)).toMatchObject({
      send: false,
      reason: 'trade-push-forbidden',
    });
  });

  it('sends at most once for the same danger, never while visible, and never without permission', () => {
    const unprotected = lineOf({ id: 'leave:BTC-PERP:no-stop', moment: 'leave', urgency: 'unprotected' });

    // Visible tab -> never sends an off-screen notice.
    expect(planUrgentNotice(unprotected, EMPTY_NOTICE_MEMORY, { now: NOW, allowed: true, hidden: false })).toMatchObject({
      send: false,
      reason: 'visible',
    });

    // Notices disallowed -> never sends.
    expect(planUrgentNotice(unprotected, EMPTY_NOTICE_MEMORY, { now: NOW, allowed: false, hidden: true })).toMatchObject({
      send: false,
      reason: 'not-allowed',
    });

    // Hidden + allowed -> fires once, then deduplicates on repeat ticks.
    const first = planUrgentNotice(unprotected, EMPTY_NOTICE_MEMORY, { now: NOW, allowed: true, hidden: true });
    expect(first.send).toBe(true);
    const second = planUrgentNotice(unprotected, first.memory, { now: NOW + 5000, allowed: true, hidden: true });
    expect(second).toMatchObject({ send: false, reason: 'already-sent' });

    // Once the danger clears (`null`), memory clears cleanly so a future danger can warn again.
    const cleared = planUrgentNotice(null, second.memory, { now: NOW + 10_000, allowed: true, hidden: true });
    expect(cleared.memory.sent).toEqual([]);
  });

  it('explicitly documents the server-side gaps for a completely closed app', () => {
    expect(OFF_SCREEN_SERVER_GAPS.length).toBeGreaterThanOrEqual(3);
  });
});
