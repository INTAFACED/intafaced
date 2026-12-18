import { describe, expect, it } from 'vitest';
import { storedText } from './testing.js';

describe('storedText', () => {
  it('still finds a secret stored in the clear, alone or inside other text', () => {
    expect(storedText([{ pin: '4321' }])).toContain('4321');
    expect(storedText([{ note: 'pin 8642 set' }])).toContain('8642');
    expect(storedText([{ v: 'abc4321' }])).toContain('4321');
    expect(storedText({ phone: '+44 20 7946 0000' }, '442079460000')).toContain('7946');
  });
});
