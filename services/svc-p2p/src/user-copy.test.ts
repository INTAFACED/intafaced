import { describe, expect, it } from 'vitest';
import { resolveP2pCopy } from './user-copy.js';

describe('resolveP2pCopy — catalog keys, never invented English', () => {
  it('unknown key does not invent copy', () => {
    const key = 'p2p.instrument.surface.that.was.never.keyed';
    const rendered = resolveP2pCopy(key);
    expect(rendered).toBe(key);
    expect(rendered).not.toMatch(/something went wrong/i);
    expect(rendered).not.toMatch(/try again/i);
    expect(rendered).not.toMatch(/cannot be taken/i);
    expect(rendered).not.toContain(' ');
  });
});
