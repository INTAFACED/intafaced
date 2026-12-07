import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// The account, security and API key rooms take their look from the kit's roles only: no old token name, raw colour,
// pixel size or font of their own in this folder's sheets. The old names are the pre-kit colour, type, font and radius
// names; the spacing steps (--if-space-*) and the motion names (--if-t-*, --if-dur-*, --if-ease*) stay.
const here = new URL('.', import.meta.url).pathname;
const SCOPED = ['screen/account.css', 'account.css'];
// A hairline, focus ring or line weight (2px or less) has no token; any other pixel size does.

function sheets(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? sheets(join(dir, entry.name)) : entry.name.endsWith('.css') ? [join(dir, entry.name)] : [],
  );
}

describe("the account rooms' sheets", () => {
  it('keeps no sheet that nothing imports: every sheet left in this folder is one of the scoped ones or imported', () => {
    const imported = (file: string) => {
      const base = file.split('/').pop()!;
      return readdirSync(here, { recursive: true, encoding: 'utf8' }).some(
        (entry) => /\.tsx?$/.test(entry) && readFileSync(join(here, entry), 'utf8').includes(`'./${base}'`),
      );
    };
    const stray = sheets(here)
      .map((file) => relative(here, file))
      .filter((file) => !SCOPED.includes(file) && !imported(file));
    expect(stray).toEqual([]);
  });
});
