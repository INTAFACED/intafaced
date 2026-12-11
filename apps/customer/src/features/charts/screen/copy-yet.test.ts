import { describe, expect, it } from 'vitest';
import { chartsMessages } from './copy';

describe('charts copy: no line promises a later state', () => {
  it('no charts line contains the word yet', () => {
    const values = Object.values(chartsMessages);
    expect(values.length).toBeGreaterThan(0);
    expect(values.filter((v) => /\byet\b/i.test(v))).toEqual([]);
  });
});
