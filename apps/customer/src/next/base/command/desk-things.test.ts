/** Which of the hundred requests Home hands to the desk. */
import { expect, it } from 'vitest';
import { HUNDRED, type Part } from '../../ui/desk/hundred.testkit.ts';
import { onDesk } from './desk-things.ts';

const handed = (part: Part): string[] => HUNDRED[part].map(([typed]) => typed).filter(onDesk);

// Catches: "highest funding" on Home that offers to add money, because only the desk has scans, indicators and boxes.
it('hands over what only the desk has', () => {
  expect(HUNDRED.study.map(([typed]) => typed).filter((typed) => !onDesk(typed))).toEqual(['btc funding']);
  expect(handed('find')).toEqual([
    'highest funding',
    'negative funding',
    'oi increase',
    'most volume',
    'oversold coins',
    'rsi below 30',
    'breakouts',
    'show me markets with rising open interest',
    'show me markets with falling open interest',
    'falling open interest',
    'which coins are oversold right now',
    'outperforming btc',
    'biggest trades on btc',
    'who is buying btc right now',
    'show the spread',
  ]);
  expect(handed('arrange')).toEqual([
    'hide order book',
    'full screen chart',
    'add a widget',
    'save layout',
    'hotkeys',
    'bigger text',
    'reset layout',
  ]);
});
// Catches: an order, a payment or an answer about somebody's own money that Home could give itself, sent away to another page.
it('keeps every order, answer and payment', () => {
  for (const part of ['size', 'enter', 'protect', 'manage many', 'step away', 'results', 'money'] as const)
    expect(handed(part)).toEqual([]);
  for (const typed of [
    'done 1h',
    'break 4h',
    'long btc 1h',
    'pay 15m',
    'add money',
    'save my activity',
    'hide my balance',
    'open orders',
    'my scans',
  ])
    expect(onDesk(typed), typed).toBe(false);
});
