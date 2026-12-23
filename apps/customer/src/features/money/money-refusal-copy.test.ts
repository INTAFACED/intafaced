import { describe, expect, it } from 'vitest';
import { settleRefusal } from './money-refusal-copy';

describe('reading a refusal that has come back', () => {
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
