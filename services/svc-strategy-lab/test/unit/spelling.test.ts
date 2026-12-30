import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { draftFrom } from '../../src/intake/intake.js';
import { spelled } from '../../src/intake/spelling.js';

const words = (text: string) => draftFrom({ from: 'words', text });

describe('a slip of the finger', () => {
  it('is put right when it can only have been one word, and that is said before the yes', () => {
    const d = words('buy ethreum wehn RSI is bellow 30, sel at RSI 70, stopp 3%');
    const right = words('buy ethereum when RSI is below 30, sell at RSI 70, stop 3%');
    expect(d.strategy).toEqual(right.strategy);
    const said = d.notes.map((n) => n.why);
    for (const [typed, meant] of [
      ['ethreum', 'ethereum'],
      ['wehn', 'when'],
      ['bellow', 'below'],
      ['sel', 'sell'],
      ['stopp', 'stop'],
    ])
      expect(said).toContain(`"${typed}" was read as "${meant}"`);
    expect(right.notes.map((n) => n.why).join(' ')).not.toContain('was read as');
  });

  it.each(['other', 'right', 'fails', 'bitcoins', 'the 5-day', 'NEAR', '$bitcon', 'x-bitcon', 'well', 'form5', 'rices'])(
    'is not made of: %s',
    (text) => {
      expect(spelled(text, ['NEAR'])).toEqual({ text, notes: [] });
    },
  );

  it('is never put right where the text can be read as it is', () => {
    expect(
      words('Buy BTC when price is above 3. 3% stop')
        .notes.map((n) => n.why)
        .join(' '),
    ).not.toContain('was read as');
  });

  it('knows every longer word the reader knows, so that none of them is taken for a slip of another', () => {
    const source = readFileSync(new URL('../../src/intake/words.ts', import.meta.url), 'utf8');
    const known = [...source.matchAll(/(?:r\.take|words)\(([^)]*)\)/g)]
      .flatMap(([, inside = '']) => [...inside.matchAll(/'([^']+)'/g)].flatMap(([, phrase = '']) => phrase.split(/[ |]/)))
      .map((word) => word.replace('?', ''))
      .filter((word) => /^[a-z]{5,}$/.test(word));
    expect(known.length).toBeGreaterThan(80);
    expect([...new Set(known)].filter((word) => spelled(word, []).text !== word)).toEqual([]);
  });
});
