/** What a service's refusal is turned into for a person. */
import { afterEach, expect, it, vi } from 'vitest';
import { notSent, refusedAs, said } from './words';

afterEach(() => vi.useRealTimers());

// Catches: "seen at 2026-12-24T10:44:10.960Z … until the day resets at 2026-12-25T00:00:00.000Z" under an order that the person's own limit stopped.
it('says when trading opens again after the own limit for a day, and never shows a moment as a machine writes it', () => {
  vi.useFakeTimers({ now: Date.parse('2026-12-24T13:33:00Z') });
  const code = 'trade.daily_loss_limit_reached',
    message = "today's loss was seen at 2026-12-24T10:44:10.960Z, so no new order is placed until 2026-12-25T00:00:00.000Z (00:00 UTC)",
    at = new Date('2026-12-25T00:00:00Z'),
    time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`,
    words = `You reached your own loss limit for today. New trades open again ${at.getDate() === new Date().getDate() ? '' : 'tomorrow '}${time}. Nothing was sent.`;
  expect(refusedAs({ ok: false, reason: 'refused', code, message } as never).words).toBe(words);
  expect(notSent({ kind: 'refused', code, message, beforeWallet: true })?.words).toBe(words);
  expect(notSent({ kind: 'outcome', outcome: { accepted: false, refusal: { code, detail: message } } } as never)?.words).toBe(words);
  // Any other refusal that carries one.
  expect(said(message)).not.toMatch(/\d{4}-\d\d|[TZ]\d|\.\d{3}/);
  expect(said('Wait until 2026-12-24T14:00:00Z')).toMatch(/^Wait until \d\d:\d\d( on .+)?\.$/);
});

// Catches: "Practice could not be read just now", our own exchange's name in the middle of a refusal, or lowercase "practice money"/"practice account".
it('calls our own exchange the exchange in what a service says', () => {
  expect(said('Practice could not be read just now')).toBe('The exchange could not be read just now.');
  expect(said('SOL is not listed on Practice')).toBe('SOL is not listed on the exchange.');
  expect(said('SOL is not listed on practice')).toBe('SOL is not listed on the exchange.');
  expect(said('you have 500 USDC of practice money free')).toBe('You have 500 USDC free.');
  expect(said('only USDC leaves the practice account')).toBe('Only USDC leaves the trading account.');
  expect(said('not enough practice money')).toBe('Not enough money.');
  // Real words containing "practice" as a substring stay untouched.
  expect(said('best practices apply')).toBe('Best practices apply.');
  expect(said('malpractice check failed')).toBe('Malpractice check failed.');
  // Raw dotted service codes are turned into plain copy.
  expect(said('trade.unknown_service_code')).not.toContain('trade.unknown_service_code');
  // Catches: "That is already your handle [identity.handle_unchanged]." (seen by the night's automatic traders).
  expect(said('That is already your handle [identity.handle_unchanged]')).toBe('That is already your handle.');
  expect(said('Between 3 and 20 [letters] (see below)')).toBe('Between 3 and 20 [letters] (see below).');
});

// Catches: "send removesStop to take it off" under a cancel, which no person can do.
it('names only what a person can press where a cancel would leave less stop', () => {
  const code = 'trade.venue_stop_left_open',
    message =
      'cancelling this would leave the long position on ETH-PERP with less stop than it has now: place the new stop first, or send removesStop to take it off. Nothing was sent';
  for (const words of [
    refusedAs({ ok: false, reason: 'refused', code, message } as never).words,
    notSent({ kind: 'refused', code, message, beforeWallet: true })?.words,
  ]) {
    expect(words).toContain('less stop than it has now');
    expect(words).toMatch(/Nothing was sent\.$/);
    expect(words).not.toContain('removesStop');
  }
});
