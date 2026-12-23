import { describe, expect, it } from 'vitest';
import { REST_ROUTES } from './api.js';

describe('API surface', () => {
  it('exposes no withdrawal route — an API key must never move value off-platform', () => {
    const paths = Object.values(REST_ROUTES).map((r) => r.path);
    expect(paths.some((p) => /withdraw|payout|transfer/i.test(p))).toBe(false);
  });
});
