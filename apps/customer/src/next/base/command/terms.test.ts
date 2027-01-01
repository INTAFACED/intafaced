import { describe, expect, it } from 'vitest';
import { term } from './terms.ts';

describe('what a trading word means', () => {
  it.each([
    ['what is a stop loss', 'Stop loss'],
    ['what is auto-sell', 'Stop loss'],
    ['what is auto-close', 'Stop loss'],
    ['explain SL', 'Stop loss'],
    ['what does short mean?', 'Short'],
    ['how does funding work', 'Funding'],
    ['what is margin', 'Margin'],
    ['what is isolated margin', 'Isolated margin'],
    ['what is cross margin', 'Cross margin'],
    ['what is tp', 'Take profit'],
    ['what is a target', 'Take profit'],
    ['what is a stop entry', 'Stop entry'],
    ['what is a partial fill', 'Partially filled'],
    ['explain waiting orders', 'Open orders'],
    ['what is open P&L', 'PnL'],
    ['what is reduce-only', 'Reduce only'],
    ['explain maker only', 'Post only'],
    ['explain leverage', 'Leverage'],
    ['what is a limit order', 'Limit order'],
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
