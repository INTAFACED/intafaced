import { describe, expect, it } from 'vitest';
import { METHOD_ID_PAD_CLASS, METHOD_ID_PAD_SQL } from './instruments.js';

/**
 * THE FIELD RULES — pure, no database, exhaustive.
 *
 * These are the rules an operator's method schema is held to, and the rules a
 * user's account details are then held to against it. Both halves are here
 * because both are places where being lenient produces something worse than an
 * error: a schema that quietly accepts nonsense rejects every real user
 * afterwards, and details that quietly accept an undeclared field give us
 * personal data nobody designed, validates, protects or deletes.
 *
 * Nothing in this file names a real payment method or a real market's
 * requirements. That is the whole design — see `instruments.ts`.
 */

describe('normalising the keys of the registry', () => {
  // The board filters in SQL with this class; it must be exactly what `trim()` strips, or an
  // offer takeable by a method is missing from that method's board.
  it('names in its SQL pad class exactly the characters trim() strips', () => {
    const pad = new RegExp(`^[${METHOD_ID_PAD_CLASS}]$`);
    for (let cp = 0; cp <= 0xffff; cp++) {
      const ch = String.fromCharCode(cp);
      expect(pad.test(ch), `U+${cp.toString(16).padStart(4, '0')}`).toBe(ch.trim() === '');
    }
    const sqlTrim = new RegExp(METHOD_ID_PAD_SQL, 'g');
    expect('\u00a0\u000bBank Transfer\u3000\ufeff'.replace(sqlTrim, '')).toBe('Bank Transfer');
  });
});
