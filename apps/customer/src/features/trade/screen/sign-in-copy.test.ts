import { expect, it } from 'vitest';
import { buyCopy } from './buy/copy';
import { convertCopy } from './convert/copy';
import { otcCopy } from './otc/copy';

// Catches: signed-out buy, convert and the quote desk saying "Log in" while the top bar on the same screen says "Sign in"; copy is free text, so no type or lint sees two words for one act.
it('signed-out buy, convert and the quote desk say Sign in, as the top bar does', () => {
  const buy = buyCopy.forLocale('en').t;
  const convert = convertCopy.forLocale('en').t;
  const otc = otcCopy.forLocale('en').t;
  const said = [buy('Log in to buy'), buy('Log in to sell'), convert('Log in to convert'), otc('Log in')];
  expect(said).toEqual(['Sign in to buy', 'Sign in to sell', 'Sign in to convert', 'Sign in']);
});
