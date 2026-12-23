import { describe, expect, it } from 'vitest';
import { REFUSAL_CHECKED_WRITES, settleRefusal } from './money-refusal-copy';

describe('reading a refusal that has come back', () => {
  it('covers exactly the writes whose refusals were read in the bank', () => {
    expect([...REFUSAL_CHECKED_WRITES].sort()).toEqual([
      'business.removeMember',
      'business.runPayroll',
      'business.setMemberRole',
      'cards.controls.block',
      'cards.controls.lift',
      'cards.issue',
      'cards.setChannels',
      'cards.setLimits',
      'cards.setStatus',
      'ramps.destinations.rename',
      'sharedPots.accept',
      'sharedPots.cancelInvite',
      'sharedPots.decline',
      'sharedPots.freezeCard',
      'sharedPots.invite',
      'sharedPots.leave',
      'sharedPots.linkCard',
      'sharedPots.remove',
      'sharedPots.unlinkCard',
      'spaces.create',
      'transfers.create',
      'transfers.toUser',
      'transfers.updateSchedule',
    ]);
  });
  it('reads a duplicate space name as changing nothing, with a way out', () => {
    const settled = settleRefusal(
      { ok: false, reason: 'error', status: 409, code: 'bank.space_name_taken', message: 'bank.space_name_taken' },
      'spaces.create',
    );
    expect(settled.refusedFirst).toBe(true);
    expect(settled.outcome).toMatchObject({
      reason: 'error',
      message: expect.stringMatching(/Pick another name\. Nothing was changed\.$/),
    });
  });
  it.each(['transfers.create', 'transfers.toUser'])(
    'never calls a conflict or a lost ledger answer on %s a clean refusal: the money may already have moved',
    (procedure) => {
      const answers = [
        { status: 409, code: 'bank.personal_transfer_conflict', reason: 'error' },
        { status: 409, code: 'bank.transfer_message_conflict', reason: 'error' },
        { status: 503, code: 'bank.ledger_outcome_unknown', reason: 'uncertain' },
      ] as const;
      for (const answer of answers) {
        const settled = settleRefusal({ ok: false, message: 'operator text', ...answer }, procedure);
        expect(settled.refusedFirst, answer.code).toBe(false);
        expect(settled.outcome, answer.code).toMatchObject({ ok: false, reason: 'uncertain' });
      }
    },
  );
});
