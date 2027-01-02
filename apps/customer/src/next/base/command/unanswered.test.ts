// @vitest-environment happy-dom
/** What leaves the page of a request that has no answer: never who, where to or how much. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { answered, leftUnanswered, unanswered, UNANSWERED, withoutPrivate } from './unanswered.ts';

const heard: string[] = [];
const hear = (e: Event): void => void heard.push((e as CustomEvent<string>).detail);
beforeEach(() => {
  heard.length = 0;
  vi.useFakeTimers();
  window.addEventListener(UNANSWERED, hear);
});
afterEach(() => {
  answered();
  window.removeEventListener(UNANSWERED, hear);
  vi.useRealTimers();
});

// Catches: an amount, an address, somebody's name or a wallet's words written down on the beta's machine.
it.each([
  ['heat map for eth', 'heat map for eth'],
  ['twap $10,000 over 2 hours', 'twap # over # hours'],
  ['watch 0x52908400098527886E0F7030069857D2E4169EE7', 'watch (address)'],
  ['tell ann@example.com', 'tell (address)'],
  ['open www.example.com/ann', 'open (address)'],
  ['schedule 50 to alex every friday', 'schedule # to (name) every friday'],
  ['tell jo about my win rate', 'tell (name) about my win rate'],
  ['chart with volume and rsi', 'chart with volume and rsi'],
  ['scan for breakouts', 'scan for (name)'],
  ['pay alex smith 50 on friday', 'pay (name) (name) # on friday'],
  ['alexandra pays me 20', '(name) pays me #'],
  ['remind Mara about rent', 'remind (name) about rent'],
  ['abandon ability able about above absent absorb abstract absurd abuse access accident', null],
  ['12,500.00', null],
  ['0x52908400098527886E0F7030069857D2E4169EE7', null],
])('“%s” leaves as “%s”', (typed, kept) => {
  expect(
    withoutPrivate(
      typed,
      ['Mara', 'Alex', 'Alexandra'].filter((n) => typed.includes('Mara') && n === 'Mara'),
    ),
  ).toBe(kept);
});
it('takes out the names this person gave, in any case and with their second half', () => {
  expect(withoutPrivate('split dinner with mara and Jo Lee', ['Mara Lind', 'Jo Lee'])).toBe('split dinner with (name) and (name)');
  expect(withoutPrivate('marathon mode', ['Mara'])).toBe('marathon mode');
});
// Catches: Search breaks down for whoever has a saved name with a sign in it, such as Ann-Marie or jo_lee.
it('takes out a name with signs in it', () => {
  for (const name of ['jo_lee', 'Ann-Marie', 'O’Brien', "O'Brien", 'A.B. (Rent) 1/2', 'x\\_y #1 & co', '🀆 [Jo]'])
    expect([name, withoutPrivate(`heat map like ${name} has`, [name])]).toEqual([name, 'heat map like (name) has']);
});
it('leaves only once the person has stopped typing or gone, never while an answer may come, and once for the same words', () => {
  unanswered('heat ma', []);
  vi.advanceTimersByTime(1_000);
  unanswered('heat map', []);
  vi.advanceTimersByTime(2_600);
  expect(heard).toEqual(['heat map']);
  unanswered('new thing', []);
  answered();
  vi.advanceTimersByTime(5_000);
  expect(heard).toEqual(['heat map']);
  unanswered('another thing', []);
  leftUnanswered();
  unanswered('heat map', []);
  leftUnanswered();
  expect(heard).toEqual(['heat map', 'another thing']);
});
it('leaves in its time also while every price has the box read the same line again', () => {
  for (let at = 0; at < 2_400; at += 400) {
    // The box forgets what stood there, reads it anew and finds no answer again.
    answered();
    unanswered('paint my chart purple', []);
    vi.advanceTimersByTime(400);
  }
  expect(heard).toEqual([]);
  answered();
  unanswered('paint my chart purple', []);
  vi.advanceTimersByTime(100);
  expect(heard).toEqual(['paint my chart purple']);
});
