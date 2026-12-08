import { describe, expect, it } from 'vitest';
import { resolveWsCopy } from './copy.js';

describe('resolveWsCopy — catalog keys, never invented English', () => {
  it('does not invent English for an unknown close key', () => {
    const key = 'ws.close.surface.that.was.never.keyed';
    const rendered = resolveWsCopy(key);
    expect(rendered).not.toMatch(/something went wrong/i);
    expect(rendered).not.toMatch(/unknown market/i);
    expect(rendered).not.toMatch(/try again/i);
    expect(rendered).not.toContain(' ');
  });
});
