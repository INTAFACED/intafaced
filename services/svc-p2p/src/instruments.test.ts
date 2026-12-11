import { describe, expect, it } from 'vitest';
import { METHOD_ID_PAD_CLASS, METHOD_ID_PAD_SQL } from './instruments.js';


describe('normalising the keys of the registry', () => {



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







