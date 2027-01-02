import { describe, expect, it } from 'vitest';
import type { Known, Problem, Who } from '../plug';
import { walletFirst } from './wallet-first';

const start = async (): Promise<void> => {};
const as = (who: Partial<Who>): Known<Who> =>
  ({ is: 'known', value: { as: 'person', name: null, blocked: null, ...who }, at: 0 }) as Known<Who>;
const closed = as({ blocked: 'Your wallet is not open in this tab yet.', next: { words: 'Open your wallet', wallet: true, start } });
const stops: Problem = { field: 'account', words: 'Connect a wallet to see it.', weight: 'stops' };

describe('what stops a form while the wallet is closed', () => {
  it('is the wallet, with the button that opens it, and the rest of the answer stays', () => {
    expect(walletFirst({ gives: null, problems: [stops] }, closed)).toEqual({
      gives: null,
      problems: [
        {
          field: 'account',
          words: 'Your wallet is not open in this tab yet.',
          weight: 'stops',
          next: { words: 'Open your wallet', wallet: true, start },
        },
      ],
    });
  });

  // Catches: a visitor who picks an amount and reads "Reading the market." for ever, though nothing is on its way.
  it('is the sign-in for a visitor, also while something says that it is being read', () => {
    const reading: Problem = { field: 'market', words: 'Reading the market.', weight: 'stops', reading: true };
    const visitor = as({ as: 'visitor', blocked: 'Sign in to trade.' });
    expect(walletFirst({ problems: [reading] }, visitor)).toEqual({
      problems: [{ field: 'account', words: 'Sign in to trade.', weight: 'stops' }],
    });
    expect(walletFirst({ problems: [] }, visitor)).toEqual({ problems: [] });
  });

  // Catches: whoever just signed up reading "Reading the market." while it is their own account that is being opened.
  it('is the account while its wallet is being made, with nothing to press', () => {
    const reading: Problem = { field: 'market', words: 'Reading the market.', weight: 'stops', reading: true };
    const making = as({ blocked: 'Opening your account…', noWalletYet: true });
    expect(walletFirst({ problems: [reading] }, making)).toEqual({
      problems: [{ field: 'account', words: 'Opening your account…', weight: 'stops', reading: true }],
    });
    expect(walletFirst({ problems: [] }, making)).toEqual({ problems: [] });
  });

  it('changes nothing when only a warning stands, the wallet is open, or another step is missing', () => {
    const warned = { problems: [{ ...stops, weight: 'warns' as const }] };
    const stopped = { problems: [stops] };
    expect(walletFirst(warned, closed)).toBe(warned);
    expect(walletFirst(stopped, as({}))).toBe(stopped);
    expect(walletFirst(stopped, as({ next: { words: 'Allow trading', start } }))).toBe(stopped);
    expect(walletFirst(stopped, { is: 'loading' } as Known<Who>)).toBe(stopped);
  });
});
