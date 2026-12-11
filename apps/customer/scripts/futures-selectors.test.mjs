import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LIST, build, render } from './futures-selectors.mjs';

const checkedIn = () => JSON.parse(readFileSync(LIST, 'utf8'));

describe('futures-selectors: the checked-in list', () => {
  it('is current: written from the tests as they are (run the script with --write after changing one)', async () => {
    const list = checkedIn();
    expect(await render(build({ projectState: null, previous: list }))).toBe(readFileSync(LIST, 'utf8'));
  });
});
