import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** A sheet as the browser reads it: comments, and the look-drift-allow notes in them, set aside. */

describe("person-to-person trading draws from the desk's kit (#13330)", () => {
  it('the old offer sheet, whose rules no element matched any more, is gone', () => {
    expect(existsSync('src/features/pay/p2p-offer.css')).toBe(false);
  });
});
