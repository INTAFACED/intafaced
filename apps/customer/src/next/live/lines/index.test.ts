import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EMPTY_SILENCE,
  ONE_LINE_STORAGE_KEY,
  SILENCE_AFTER,
  TEST_MONEY_MARKER_SELECTOR,
  URGENCY_ORDER,
  chooseLine,
  clearSilence,
  compareLines,
  deskSlotOf,
  isDraft,
  isMoneyMove,
  isOpen,
  isSilenced,
  isTestMoneyPage,
  isUrgentNotice,
  isValidLine,
  lineId,
  oneLineOn,
  pick,
  recordDismiss,
  recordIgnore,
  urgencyOf,
  type Facts,
  type Line,
  type Moment,
  type Speaker,
} from './index.ts';

const NOW = Date.UTC(2026, 11, 26, 10, 0, 0);

const calmFacts = (over: Partial<Facts> = {}): Facts => ({
  now: NOW,
  mode: 'test',
  account: {
    is: 'known',
    at: NOW,
    value: { equity: '10000', free: '10000', withdrawable: '10000', marginUsed: '0', openProfit: '0' },
  },
  positions: { is: 'known', at: NOW, value: [] },
  orders: { is: 'known', at: NOW, value: [] },
  markets: { is: 'known', at: NOW, value: [] },
  quotes: { is: 'known', at: NOW, value: {} },
  dangers: { is: 'known', at: NOW, value: [] },
  ...over,
});

const makeLine = (over: Partial<Line> & Pick<Line, 'id' | 'moment'>): Line => ({
  words: 'BTC has no stop. A bad night could cost you $1,140.',
  button: 'Add a stop',
  press: { do: 'protect', market: 'BTC-PERP', stop: '80000', target: 'keep' },
  stake: '1140',
  until: null,
  ...over,
});

describe('one-line contract and arbitrator', () => {
  it('supports every required field from the shared plan across all seven moments', () => {
    const samples: readonly Line[] = [
      {
        id: lineId('start', 'safe-money'),
        moment: 'start',
        words: 'How much money must stay safe?',
        button: 'Keep safe',
        press: { open: 'safe-money' },
        stake: '5000',
        until: null,
      },
      {
        id: lineId('before', 'SOL-PERP'),
        moment: 'before',
        words: 'How much can you lose on this one?',
        button: 'Buy SOL',
        press: {
          do: 'open',
          market: 'SOL-PERP',
          side: 'long',
          size: { in: 'risk', amount: '100' },
          kind: 'market',
          stop: '140',
          target: 'none',
        },
        stake: '100',
        until: null,
      },
      {
        id: lineId('open', 'SOL-PERP'),
        moment: 'open',
        words: 'An 8% drop would close both trades. Sell a third of SOL?',
        button: 'Sell a third',
        press: { do: 'close', market: 'SOL-PERP', share: '0.33', kind: 'market' },
        stake: '4200',
        until: null,
      },
      {
        id: lineId('day', '2026-12-26'),
        moment: 'day',
        words: 'You’ve lost $300 today, your own limit. New trades open again tomorrow.',
        button: 'OK',
        press: null,
        stake: '300',
        until: NOW + 14 * 3_600_000,
      },
      {
        id: lineId('loss', 'safe-transfer'),
        moment: 'loss',
        words: 'This $1,000 is from your safe money. Still move it to trading?',
        button: 'Leave it',
        press: { open: 'dismiss' },
        stake: '1000',
        until: null,
      },
      {
        id: lineId('win', '2026-12-26'),
        moment: 'win',
        words: 'You made $900. Move $300 to your safe money?',
        button: 'Move $300',
        press: { do: 'move', asset: 'USDC', amount: '300', from: 'trading', to: 'wallet' },
        stake: '300',
        until: null,
      },
      {
        id: lineId('leave', 'BTC-PERP'),
        moment: 'leave',
        words: 'BTC has no stop. A bad night could cost you $1,140.',
        button: 'Add a stop',
        press: { do: 'protect', market: 'BTC-PERP', stop: '82000', target: 'keep' },
        stake: '1140',
        until: null,
      },
    ];
    for (const line of samples) expect(isValidLine(line, NOW)).toBe(true);
    expect(isOpen(samples[0]!.press)).toBe(true);
    expect(isDraft(samples[1]!.press)).toBe(true);
    expect(isMoneyMove(samples[5]!.press)).toBe(true);
    expect(isDraft(samples[5]!.press)).toBe(false);
    expect(isOpen(samples[5]!.press)).toBe(false);
  });

  it('orders strictly: forced close > unprotected > day limit > safe money > win > what a stop sold', () => {
    expect(URGENCY_ORDER).toEqual(['forced', 'unprotected', 'day-limit', 'safe-money', 'win', 'told']);
    const forced = makeLine({ id: 'open:a', moment: 'open', stake: '10' });
    const unprotected = makeLine({ id: 'leave:a', moment: 'leave', stake: '50000' });
    const dayLimit = makeLine({ id: 'day:a', moment: 'day', stake: '90000' });
    const safeLoss = makeLine({ id: 'loss:a', moment: 'loss', stake: '1000' });
    const safeBefore = makeLine({ id: 'before:a', moment: 'before', stake: '5000' });
    const safeStart = makeLine({ id: 'start:a', moment: 'start', stake: '999999' });
    const win = makeLine({ id: 'win:a', moment: 'win', stake: '1000000' });
    const sold = makeLine({ id: 'sold:a', moment: 'sold', stake: '9000000' });

    const ordered = [forced, unprotected, dayLimit, safeLoss, safeBefore, safeStart, win, sold];
    for (let i = 0; i < ordered.length; i += 1) {
      for (let j = i + 1; j < ordered.length; j += 1) {
        const a = ordered[i]!;
        const b = ordered[j]!;
        expect(compareLines(a, b)).toBe(-1);
        expect(compareLines(b, a)).toBe(1);
        expect(chooseLine([b, a], NOW)).toEqual(a);
        expect(chooseLine([a, b], NOW)).toEqual(a);
      }
    }

    // Active safe money in trading outranks the optional one-time daily-limit setup offer (`day:offer`),
    // while a reached daily loss limit (`press: null`) still outranks safe money.
    const dayOffer = makeLine({
      id: 'day:offer',
      moment: 'day',
      urgency: 'day-limit',
      words: 'You’ve lost $250 today with no daily limit.',
      button: 'Set $500 limit',
      press: { open: 'day-limit', most: '500' },
      stake: '250',
    });
    expect(chooseLine([dayOffer, safeStart], NOW)).toEqual(safeStart);
    expect(chooseLine([safeStart, dayOffer], NOW)).toEqual(safeStart);
    expect(chooseLine([dayOffer, win], NOW)).toEqual(dayOffer);
    expect(chooseLine([dayLimit, safeStart], NOW)).toEqual(dayLimit);
  });

  it('respects explicit urgency overrides (e.g. a before-trade draft causing a forced close)', () => {
    const draftForced = makeLine({ id: 'before:liq', moment: 'before', urgency: 'forced', stake: '50' });
    const unprotected = makeLine({ id: 'leave:btc', moment: 'leave', stake: '2000' });
    expect(urgencyOf(draftForced)).toBe('forced');
    expect(chooseLine([unprotected, draftForced], NOW)).toEqual(draftForced);
  });

  it('breaks ties within the same tier and moment by exact Dec stake, never floats', () => {
    const small = makeLine({ id: 'leave:a', moment: 'leave', stake: '100000000000000000.01' });
    const large = makeLine({ id: 'leave:b', moment: 'leave', stake: '100000000000000000.02' });
    expect(chooseLine([small, large], NOW)).toEqual(large);
    expect(chooseLine([large, small], NOW)).toEqual(large);

    // Equal stake falls back deterministically to id order regardless of speaker order.
    const firstId = makeLine({ id: 'leave:btc', moment: 'leave', stake: '500' });
    const secondId = makeLine({ id: 'leave:eth', moment: 'leave', stake: '500' });
    expect(chooseLine([secondId, firstId], NOW)).toEqual(firstId);
    expect(chooseLine([firstId, secondId], NOW)).toEqual(firstId);
  });

  it('silences non-forced lines after 3 ignores, but never silences a forced close', () => {
    const forced = makeLine({ id: 'open:liq', moment: 'open', stake: '400' });
    const leave = makeLine({ id: 'leave:btc', moment: 'leave', stake: '1140' });
    const win = makeLine({ id: 'win:1', moment: 'win', stake: '300' });

    let silence = EMPTY_SILENCE;
    for (let i = 0; i < SILENCE_AFTER - 1; i += 1) {
      silence = recordIgnore(silence, leave);
      expect(isSilenced(leave, silence, NOW)).toBe(false);
      expect(chooseLine([leave, win], NOW, silence)).toEqual(leave);
    }
    silence = recordIgnore(silence, leave);
    expect(isSilenced(leave, silence, NOW)).toBe(true);
    // Next-most-urgent valid line speaks once the ignored one goes quiet.
    expect(chooseLine([leave, win], NOW, silence)).toEqual(win);

    // Clearing restores it.
    silence = clearSilence(silence, leave.id);
    expect(isSilenced(leave, silence, NOW)).toBe(false);

    // Forced close is NEVER silenced even if manually marked 99 times or dismissed until the future.
    const heavySilence = { ignored: { [forced.id]: 99, open: 99 }, until: { [forced.id]: NOW + 86_400_000 } };
    expect(isSilenced(forced, heavySilence, NOW)).toBe(false);
    expect(chooseLine([forced, leave], NOW, heavySilence)).toEqual(forced);
    expect(recordIgnore(EMPTY_SILENCE, forced)).toBe(EMPTY_SILENCE);
    expect(recordDismiss(EMPTY_SILENCE, forced, NOW)).toBe(EMPTY_SILENCE);
  });

  it('respects explicit dismissal until expiry and drops expired lines', () => {
    const day = makeLine({ id: 'day:2026-12-26', moment: 'day', button: 'OK', press: null, stake: '300', until: NOW + 3_600_000 });
    const dismissed = recordDismiss(EMPTY_SILENCE, day, NOW);
    expect(chooseLine([day], NOW + 1000, dismissed)).toBeNull();
    // Expired line never speaks even without silence (including forced).
    const expiredForced = makeLine({ id: 'open:old', moment: 'open', stake: '500', until: NOW });
    expect(chooseLine([expiredForced], NOW)).toBeNull();
  });

  it('rejects lines without a true positive figure unless honestly marked unread', () => {
    expect(isValidLine(makeLine({ id: 'win:zero', moment: 'win', stake: '0' }), NOW)).toBe(false);
    expect(isValidLine(makeLine({ id: 'win:neg', moment: 'win', stake: '-10' }), NOW)).toBe(false);
    expect(isValidLine(makeLine({ id: 'win:nan', moment: 'win', stake: 'NaN' }), NOW)).toBe(false);
    expect(isValidLine(makeLine({ id: 'win:sci', moment: 'win', stake: '1e5' }), NOW)).toBe(false);
    expect(isValidLine(makeLine({ id: 'win:empty', moment: 'win', words: '   ', stake: '100' }), NOW)).toBe(false);
    expect(
      isValidLine(
        makeLine({
          id: 'leave:bad-fig',
          moment: 'leave',
          stake: '100',
          figures: [{ name: 'loss', amount: 'not-a-number' }],
        }),
        NOW,
      ),
    ).toBe(false);

    // Honest "can't be read" is allowed even when stake could not be computed.
    const unread = makeLine({
      id: 'leave:unread',
      moment: 'leave',
      words: 'Your stops can’t be read right now.',
      button: null,
      press: null,
      stake: '0',
      unread: true,
    });
    expect(isValidLine(unread, NOW)).toBe(true);
    expect(chooseLine([unread], NOW)).toEqual(unread);
  });

  it('stays completely silent for calm accounts and read-only watched accounts', () => {
    const speakers: readonly Speaker[] = [() => null, () => null];
    expect(pick(calmFacts(), speakers)).toBeNull();

    const loud: Speaker = () => makeLine({ id: 'open:watch', moment: 'open', stake: '5000' });
    expect(pick(calmFacts({ mode: 'watching' }), [loud])).toBeNull();
    expect(pick(calmFacts({ mode: 'test' }), [loud])?.id).toBe('open:watch');
  });

  it('routes desk slots cleanly and restricts off-screen push notices to forced and unprotected only', () => {
    const moments: readonly Moment[] = ['start', 'before', 'open', 'day', 'loss', 'win', 'leave', 'sold'];
    for (const moment of moments) {
      const slot = deskSlotOf({ moment });
      expect(slot === 'ticket' || slot === 'positions').toBe(true);
    }
    expect(deskSlotOf({ moment: 'before' })).toBe('ticket');
    expect(deskSlotOf({ moment: 'day' })).toBe('ticket');
    expect(deskSlotOf({ moment: 'open' })).toBe('positions');
    expect(deskSlotOf({ moment: 'leave' })).toBe('positions');

    expect(isUrgentNotice({ moment: 'open' })).toBe(true);
    expect(isUrgentNotice({ moment: 'leave' })).toBe(true);
    expect(isUrgentNotice({ moment: 'before', urgency: 'forced' })).toBe(true);
    expect(isUrgentNotice({ moment: 'day' })).toBe(false);
    expect(isUrgentNotice({ moment: 'start' })).toBe(false);
    expect(isUrgentNotice({ moment: 'loss' })).toBe(false);
    expect(isUrgentNotice({ moment: 'win' })).toBe(false);
    expect(isUrgentNotice({ moment: 'sold' })).toBe(false);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('turns one-line on by default only with the test-money marker and stays off in real-money mode', () => {
    const emptyStorage = { getItem: () => null };
    const enabledStorage = { getItem: (k: string) => (k === ONE_LINE_STORAGE_KEY ? '1' : null) };
    const disabledStorage = { getItem: (k: string) => (k === ONE_LINE_STORAGE_KEY ? '0' : null) };
    const throwingStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
    };
    const testMarkerDoc = {
      querySelector: (selector: string) => (selector === TEST_MONEY_MARKER_SELECTOR ? ({} as Element) : null),
    };
    const plainDoc = { querySelector: () => null };

    // Without the test-money marker: OFF by default everywhere.
    expect(oneLineOn('', emptyStorage, { doc: plainDoc, moneyMode: 'test' })).toBe(false);
    expect(oneLineOn('', throwingStorage, { doc: plainDoc, moneyMode: 'test' })).toBe(false);
    expect(oneLineOn('?symbol=BTC-PERP', emptyStorage, { doc: plainDoc, moneyMode: 'test' })).toBe(false);
    expect(oneLineOn('', emptyStorage, { doc: null, moneyMode: 'test' })).toBe(false);

    // With the test-money marker (beta / non-real build): ON by default, still overridable via query/storage.
    expect(isTestMoneyPage({ doc: testMarkerDoc, moneyMode: 'test' })).toBe(true);
    expect(isTestMoneyPage({ doc: testMarkerDoc, moneyMode: '' })).toBe(true);
    expect(oneLineOn('', emptyStorage, { doc: testMarkerDoc, moneyMode: 'test' })).toBe(true);
    expect(oneLineOn('', throwingStorage, { doc: testMarkerDoc, moneyMode: 'test' })).toBe(true);
    expect(oneLineOn('?one-line=0', emptyStorage, { doc: testMarkerDoc, moneyMode: 'test' })).toBe(false);
    expect(oneLineOn('', disabledStorage, { doc: testMarkerDoc, moneyMode: 'test' })).toBe(false);

    // Planted check: in real-money mode (VITE_MONEY=real), one-line is OFF by default even if a test marker is planted in the DOM.
    expect(isTestMoneyPage({ doc: testMarkerDoc, moneyMode: 'real' })).toBe(false);
    expect(oneLineOn('', emptyStorage, { doc: testMarkerDoc, moneyMode: 'real' })).toBe(false);
    vi.stubEnv('VITE_MONEY', 'real');
    expect(isTestMoneyPage({ doc: testMarkerDoc })).toBe(false);
    expect(oneLineOn('', emptyStorage, { doc: testMarkerDoc })).toBe(false);

    // Explicit opt-in/out switches still behave deterministically.
    expect(oneLineOn('?one-line=1', emptyStorage, { doc: plainDoc, moneyMode: 'test' })).toBe(true);
    expect(oneLineOn('?one-line=true', emptyStorage, { doc: plainDoc, moneyMode: 'test' })).toBe(true);
    expect(oneLineOn('', enabledStorage, { doc: plainDoc, moneyMode: 'test' })).toBe(true);
    expect(oneLineOn('?one-line=0', enabledStorage, { doc: plainDoc, moneyMode: 'test' })).toBe(false);
  });
});
