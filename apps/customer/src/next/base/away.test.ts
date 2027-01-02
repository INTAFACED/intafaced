import { describe, expect, it } from 'vitest';
import type { Telling } from '../plug/person.ts';
import { awaySays } from './away.ts';

const told = (push: Partial<Telling['ways'][number]>): Telling => ({
  ways: [{ way: 'push', state: 'on', to: null, words: '', ...push }],
  about: [],
});

describe('what is promised to somebody who walks away', () => {
  // Catches: a promise to speak up where nobody looks, or where no message would reach them.
  it('promises a message only while our service looks and a device of theirs takes it', () => {
    const here = told({ here: true, others: 0 });
    for (const kept of ['not_covered', 'not_linked', null] as const) expect(awaySays(kept, here)).toMatchObject({ warn: true, ask: false });
    expect(awaySays('watching', null)).toBeNull();
    expect(awaySays('watching', told({ state: 'not set up' }))).toMatchObject({ warn: true, ask: true });
    expect(awaySays('watching', here)).toEqual({
      words: 'If this changes, you get one notification on this device only.',
      warn: false,
      ask: false,
    });
    expect(awaySays('watching', told({ here: false, others: 1 }))).toMatchObject({
      words: 'If this changes, you get one notification on another device.',
      ask: true,
    });
    expect(awaySays('watching', told({ here: true, others: 1 }))).toMatchObject({
      words: 'If this changes, you get one notification.',
      ask: false,
    });
  });
});
