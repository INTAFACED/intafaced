import { describe, expect, it } from 'vitest';
import { ALERT_POPUP_FRESH_MS, claimPopup, isFiredAlert, popupCandidates, type PopupStore, type RunLocked } from './alert-popups';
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
/** A lock that runs one holder at a time, as `navigator.locks` does across tabs. */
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
