import { describe, expect, it } from 'vitest';
import { term } from './terms.ts';

describe('what a trading word means', () => {
  it.each([
    ['what is a stop loss', 'A stop'],
    ['what does short mean?', 'Short'],
    ['how does funding work', 'Funding'],
    ['what is margin', 'Margin'],
    ['explain leverage', 'Leverage'],
    ['what is a limit order', 'A limit order'],
    ['what is open interest', 'Open interest'],
  ])('%s', (said, title) => {
    expect(term(said)?.title).toBe(title);
    expect(term(said)?.note).toBeTruthy();
  });
  it.each([
    'margin',
    'what is my margin',
    'what is my leverage',
    'what is btc funding',
    'short btc',
    'stop loss',
    'what is btc',
    'leverage 5',
  ])('%s is about a figure or an order, not about the word', (said) => expect(term(said)).toBeNull());
});
