import { expect, it } from 'vitest';
import { ownMoney } from './own-money.ts';

// Catches: "What about MOVE?", a trade in a coin of that name, for somebody who wants their money in their wallet, and an amount that isn't the one they typed.
it('reads money to the own wallet as a withdrawal, keeps the amount as it was typed, and leaves every other line alone', () => {
  for (const line of [
    'move money to my wallet',
    'Move my money to my wallet.',
    'send some money back to my own wallet',
    'transfer funds from trading to my wallet',
    'get my money out',
    'please take my cash out',
  ])
    expect([line, ownMoney(line)]).toEqual([line, 'take money out']);
  for (const line of ['move money to trading', 'put money in', 'put some money into my trading account'])
    expect([line, ownMoney(line)]).toEqual([line, 'deposit']);
  for (const [line, meant] of [
    ['send $100 to my wallet', 'move $100 to my wallet'],
    ['transfer 1,234.56 usdc from trading to my wallet', 'move 1,234.56 to my wallet'],
    ['send all my money to my wallet', 'move all to my wallet'],
    ['move $100 to my wallet', 'move $100 to my wallet'],
  ])
    expect([line, ownMoney(line!)]).toEqual([line, meant]);
  for (const line of [
    'long move',
    'buy $50 of move',
    'move stop btc 44200',
    'move money',
    'send 1 eth to my wallet',
    'send $100 to mara',
    'send money to a friend',
    'send $100 to my wallet and $50 to mara',
    'don’t move money to my wallet',
    'move $100 to my wallet if btc falls 5%',
    'did my money get to my wallet',
    'move 10% to my wallet',
    'move 5k to my wallet',
  ])
    expect([line, ownMoney(line)]).toEqual([line, line]);
});
