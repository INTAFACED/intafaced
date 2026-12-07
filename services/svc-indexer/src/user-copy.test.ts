import { describe, expect, it } from 'vitest';
import { userCopy } from './user-copy.js';

/**
 * Unit card — user-visible indexer copy resolves @intafaced/i18n keys
 * 1. Promise: TRK-infra.i18n slice — public/read-model refuse + halt door strings
 * 2. Break: unknown key invents English instead of echoing the dotted name
 * 3. Done bar: known key renders catalog copy; unknown key === key string
 * 4. Class N
 * 5. Paths: services/svc-indexer + packages/i18n consumer pin (do not edit catalog)
 * 6. RED: unknown key becomes a sentence
 * 7. Collision: none vs svc-support / packages/i18n catalog
 */
describe('userCopy — catalog keys, never invented English', () => {
  it('renders the dotted key when the key is not in the catalog', () => {
    const missing = 'indexer.refuse.this.key.does.not.exist';
    const rendered = userCopy(missing);

    expect(rendered).toBe(missing);
    expect(rendered).not.toMatch(/ /);
    expect(rendered).not.toMatch(/please try|something went wrong|could not find|live book|silent zero/i);
  });
});
