import { describe, expect, it } from 'vitest';
import { bindCustomerStepUp, customerStepUpPayloadHash } from '@intafaced/contracts';
import { personSendStepUp } from './person-send-terms';

describe('the step-up for a send to a person (J-bank-04 #4)', () => {
  const input = { transferId: 't-1', fromSpaceId: 'space-a', toUserId: 'user-b', amount: '40' };
  it('names exactly the strings the send carries, so identity and the bank hash the same bytes', () => {
    expect(personSendStepUp('USDT', input)).toEqual({
      scope: 'bank.step_up.transfers.toUser',
      purpose: 'transfers.toUser',
      target: 'user-b',
      amount: '40',
      fields: { transferId: 't-1', fromSpaceId: 'space-a', toUserId: 'user-b', assetId: 'USDT', amount: '40' },
    });
  });
  it('adds the note and reference only when the send has them', () => {
    expect(personSendStepUp('USDT', { ...input, note: 'Lunch', reference: 'INV-1' }).fields).toMatchObject({
      note: 'Lunch',
      reference: 'INV-1',
    });
    expect(Object.keys(personSendStepUp('USDT', { ...input, note: '' }).fields)).not.toContain('note');
  });
  it('is accepted by identity’s door and hashes what the bank hashes for that send', () => {
    const begin = personSendStepUp('USDT', { ...input, note: 'Lunch, TEST' });
    const bound = bindCustomerStepUp('actor-a', begin);
    expect(bound).toMatchObject({
      ok: true,
      payloadHash: customerStepUpPayloadHash('bank.step_up.transfers.toUser', {
        actor: 'actor-a',
        transferId: 't-1',
        fromSpaceId: 'space-a',
        toUserId: 'user-b',
        assetId: 'USDT',
        amount: '40',
        note: 'Lunch, TEST',
      }),
    });
  });
});
