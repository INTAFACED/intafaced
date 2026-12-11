import { describe, expect, it } from 'vitest';
import { recordReads } from './record-reply';
import { SUPPORT_DESK_RATING } from '@intafaced/contracts/support-desk-procedures';
import { DESK_COMMENTS_READ, noteKeyBlock } from './model';

const T1 = '11111111-1111-4111-8111-111111111111';
const U = '33333333-3333-4333-8333-333333333333';







describe('the internal note gate', () => {
  it('keys a note only from a whole read of the comments: unread or a read that filled the limit holds it, with why', () => {
    expect(noteKeyBlock(3, false)).toBeNull();
    expect(noteKeyBlock(0, false)).toBeNull();
    expect(noteKeyBlock(null, false)).toContain('could not be read');
    expect(noteKeyBlock(3, true)).toBe(
      `This ticket has ${DESK_COMMENTS_READ} or more comments, more than the desk reads, so a note cannot be told apart from one already sent.`,
    );
  });
});


describe('the rating reader', () => {
  const ok = { ticketId: T1, userId: U, score: 5, note: null, createdAt: '2026-10-17T02:00:00.000Z' };
  it('null is "not rated"; a good row is a rating; anything else is unreadable', () => {
    expect(SUPPORT_DESK_RATING.output.safeParse(null)).toMatchObject({ success: true, data: null });
    expect(recordReads(SUPPORT_DESK_RATING, ok)).toEqual(ok);
    expect(recordReads(SUPPORT_DESK_RATING, { ...ok, score: 0 })).toBeNull();
    expect(recordReads(SUPPORT_DESK_RATING, { ...ok, score: 2.5 })).toBeNull();
    expect(recordReads(SUPPORT_DESK_RATING, { ...ok, note: 3 })).toBeNull();
    expect(recordReads(SUPPORT_DESK_RATING, { ...ok, userId: 'x' })).toBeNull();
    expect(recordReads(SUPPORT_DESK_RATING, '5')).toBeNull();
  });
});

