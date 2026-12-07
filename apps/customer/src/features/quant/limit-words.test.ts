import { describe, expect, it } from 'vitest';
import { limitText, type LimitWords } from './limit-words';

const words: LimitWords = {
  seconds: (n) => `${n} s`,
  oneSecond: '1 second',
  bytes: (n) => `${n} B`,
  kb: (n) => `${n} KB`,
  mb: (n) => `${n} MB`,
  characters: (n) => `${n} chars`,
};

describe('limitText', () => {
  it('shows a value that is not a whole number as it is', () => {
    expect(limitText('1e6', 'bytes', words)).toBe('1e6');
  });
});
