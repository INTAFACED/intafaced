import { describe, expect, it } from 'vitest';
import { REDESIGN_ROUTES } from './routes.js';
import { STORED } from './harness.test-support.js';

describe('the redesign routes', () => {
  it('answer exactly the stored routes, one route each', () => {
    const keys = REDESIGN_ROUTES.map((r) => r.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect([...keys].sort()).toEqual(Object.keys(STORED).sort());
  });
});
