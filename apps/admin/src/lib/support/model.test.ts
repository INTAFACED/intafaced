import { describe, expect, it } from 'vitest';
import { DESK_COMMENTS_READ, noteKeyBlock } from './model';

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
