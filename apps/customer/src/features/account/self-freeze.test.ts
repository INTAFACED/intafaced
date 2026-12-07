import { describe, expect, it } from 'vitest';
import { freezeDone, freezeStatus } from './self-freeze';

describe('self-service freeze', () => {
  it('reads the service answers', () => {
    expect(freezeStatus.parse({ frozen: false, reason: null, since: null }).frozen).toBe(false);
    expect(freezeStatus.safeParse({ frozen: true, reason: 'other', since: 'x' }).success).toBe(false);
    expect(freezeDone.parse({ frozen: true, reason: 'compromise', since: '2026-10-20T00:00:00Z', changed: true }).changed).toBe(true);
    expect(freezeDone.safeParse({ frozen: false, reason: 'compromise', since: 'x', changed: false }).success).toBe(false);
  });
});
