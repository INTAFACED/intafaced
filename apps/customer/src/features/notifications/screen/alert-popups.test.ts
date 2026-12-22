import { describe, expect, it } from 'vitest';
import {
  ALERT_POPUP_FRESH_MS,
  anotherTabShows,
  claimPopup,
  firedWhileAway,
  isFiredAlert,
  markLooked,
  popupCandidates,
  withThousands,
  type PopupStore,
  type RunLocked,
} from './alert-popups';
import type { Notification } from './notify-api';

const NOW = Date.parse('2026-12-04T02:04:05Z');
function note(id: string, kind: string, createdAt: number, readAt: string | null = null): Notification {
  return {
    id,
    userId: 'u1',
    kind,
    titleKey: 't',
    bodyKey: 'b',
    title: 'Price alert',
    body: 'BTC-PERP crossed above 53576 (mark 53590).',
    params: {},
    href: null,
    severity: 'action',
    readAt,
    createdAt: new Date(createdAt).toISOString(),
  };
}
function memoryStore(): PopupStore {
  const data = new Map<string, string>();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}
function serialLock(): RunLocked {
  let tail: Promise<unknown> = Promise.resolve();
  return (_name, run) => {
    const next = tail.then(() => run());
    tail = next;
    return next;
  };
}

describe('which fired alerts pop up', () => {
  it('only fired alerts, unread, from the last few minutes, oldest first', () => {
    const items = [
      note('b', 'alert.price.crossed', NOW - 1_000),
      note('a', 'alert.whale.crossed', NOW - 2_000),
      note('c', 'trade.fill', NOW - 1_000),
      note('d', 'alert.price.crossed', NOW - ALERT_POPUP_FRESH_MS - 1),
      note('e', 'alert.price.crossed', NOW - 1_000, new Date(NOW).toISOString()),
    ];
    expect(popupCandidates(items, NOW).map((n) => n.id)).toEqual(['a', 'b']);
    expect(isFiredAlert({ kind: 'alert.liquidation_proximity.crossed' })).toBe(true);
    expect(isFiredAlert({ kind: 'alert.price.created' })).toBe(false);
  });

  it('one alert is claimed by one tab, however many ask at once', async () => {
    const store = memoryStore();
    const lock = serialLock();
    const answers = await Promise.all([1, 2, 3].map(() => claimPopup('n1', store, lock)));
    expect(answers.filter(Boolean)).toHaveLength(1);
    expect(await claimPopup('n1', store, lock)).toBe(false);
    expect(await claimPopup('n2', store, lock)).toBe(true);
  });

  it('a broken shared list still lets the alert show', async () => {
    const store = memoryStore();
    store.setItem('intafaced:alert-popups-shown', '{not json');
    expect(await claimPopup('n1', store, serialLock())).toBe(true);
  });
});

describe('what fired while nobody looked', () => {
  const minutes = (n: number) => NOW - n * 60_000;
  const items = [
    note('fresh', 'alert.price.crossed', minutes(1)),
    note('late', 'alert.price.crossed', minutes(20)),
    note('early', 'alert.price.crossed', minutes(50)),
    note('read', 'alert.price.crossed', minutes(30), new Date(minutes(5)).toISOString()),
    note('before', 'alert.price.crossed', minutes(70)),
  ];

  // Catches: an alert missed while away, or one already read told again, because only the time or only the read mark was looked at.
  it('is every unread alert since the last look that is too old to pop up by itself, oldest first', () => {
    expect(firedWhileAway(items, minutes(60), NOW).map((n) => n.id)).toEqual(['early', 'late']);
  });

  // Catches: a new trader greeted with every alert that ever fired, or a notice about an absence of four seconds.
  it('is nothing on a first visit, or for a person who never left', () => {
    expect(firedWhileAway(items, null, NOW)).toEqual([]);
    expect(firedWhileAway(items, NOW - 4_000, NOW)).toEqual([]);
  });

  // Catches: two tabs that both ring, or neither, after the one on screen was closed.
  it('a hidden tab leaves the alert to a tab that is on screen, and takes it once that tab is gone', () => {
    const store = memoryStore();
    expect(markLooked('u1', true, NOW, store)).toBeNull();
    expect(markLooked('u1', false, NOW + 2_000, store)).toBe(NOW);
    expect(anotherTabShows('u1', NOW + 10_000, store)).toBe(true);
    expect(anotherTabShows('u1', NOW + 30_000, store)).toBe(false);
    expect(anotherTabShows('u2', NOW, store)).toBe(false);
  });
});

// Catches: a thousands separator put into the trader's own note, a market's name or a time, or missing from the price.
describe('the prices in a notice', () => {
  const fired = { targetPrice: '53576', markPrice: '53590.25' };
  it('take thousands separators, and nothing else in the words does', () => {
    expect(withThousands('BTC-PERP crossed above 53576 (best bid 53590.25). Sell 53576 at 1000PEPE-PERP', fired)).toBe(
      'BTC-PERP crossed above 53,576 (best bid 53,590.25). Sell 53576 at 1000PEPE-PERP',
    );
    expect(withThousands('Your order 53576 was filled.', {})).toBe('Your order 53576 was filled.');
  });
});
