import { describe, expect, it } from 'vitest';
import { CopyError } from './errors.js';
import { rethrowCopyFollowUnique, COPY_FOLLOW_LIVE_INDEX } from './follow-store.js';



describe('CopyFollowStore unique (follower, leader)', () => {


  it('rethrowCopyFollowUnique maps 23505 and passes other failures through', () => {
    expect(() => rethrowCopyFollowUnique(Object.assign(new Error('dup'), { code: '23505' }))).toThrow(CopyError);
    expect(() => rethrowCopyFollowUnique(Object.assign(new Error('fk'), { code: '23503' }))).toThrow(/fk/);
    expect(() =>
      rethrowCopyFollowUnique(Object.assign(new Error('dup'), { code: '23505', constraint_name: COPY_FOLLOW_LIVE_INDEX })),
    ).toThrow(CopyError);
    expect(() =>
      rethrowCopyFollowUnique(Object.assign(new Error('other key'), { code: '23505', constraint_name: 'copy_follows_pkey' })),
    ).toThrow(/other key/);
    try {
      rethrowCopyFollowUnique(Object.assign(new Error('dup'), { code: '23505' }));
    } catch (err) {
      expect(err).toMatchObject({ code: 'trade.copy_already_following' });
      expect((err as { code: string }).code).not.toBe('23505');
    }
  });







});








