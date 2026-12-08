import { describe, expect, it } from 'vitest';
import { supportAwaitingMineSchema } from './support-awaiting.js';

const ID = '11111111-1111-4111-8111-111111111111';
const SINCE = '2026-10-20T01:00:00.000Z';

describe('supportAwaitingMineSchema', () => {
  it('refuses a count and a pointer that disagree', () => {
    expect(supportAwaitingMineSchema.safeParse({ count: 2, longestWaiting: null }).success).toBe(false);
    expect(supportAwaitingMineSchema.safeParse({ count: 0, longestWaiting: { ticketId: ID, since: SINCE } }).success).toBe(false);
  });
});
