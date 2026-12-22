import { describe, expect, it } from 'vitest';
import { confirmPhrase, describeRequest, readDeskRequest, requestReason, type DeskRequest } from './approval-packet';

describe('card freeze and account close requests', () => {
  const cardId = '9f8e7d6c-1111-4222-8333-444455556666';
  const userId = '5a3b9c10-1111-4222-8333-444455556666';
  const reason = 'TEST owner reported the card stolen';
  const freeze: DeskRequest = { kind: 'bank.card.status', cardId, status: 'frozen', reason };
  const close: DeskRequest = { kind: 'identity.account.close', userId, reasonCode: 'fraud', reason, version: '3' };

  it('are read strictly: exact keys, a uuid, a known status or reason code, and a real reason', () => {
    expect(readDeskRequest(freeze)).toEqual(freeze);
    expect(readDeskRequest({ ...freeze, cardId: 'ABC' })).toBeNull();
    expect(readDeskRequest({ ...freeze, status: 'gone' })).toBeNull();
    expect(readDeskRequest({ ...freeze, reason: 'short' })).toBeNull();
    expect(readDeskRequest({ ...freeze, note: 'extra' })).toBeNull();
    expect(readDeskRequest(close)).toEqual(close);
    expect(readDeskRequest({ ...close, userId: 'x' })).toBeNull();
    expect(readDeskRequest({ ...close, reasonCode: 'because' })).toBeNull();
    expect(readDeskRequest({ ...close, reason: '' })).toBeNull();
    expect(readDeskRequest({ ...close, note: 'extra' })).toBeNull();
  });
  it('name the card or account in the phrase, say what happens, and carry the reason', () => {
    expect(confirmPhrase(freeze)).toBe('FREEZE CARD 9f8e7d6c');
    expect(confirmPhrase(close)).toBe('CLOSE ACCOUNT 5a3b9c10');
    expect(describeRequest(freeze)).toContain('its owner cannot unfreeze it');
    expect(describeRequest(close)).toContain('it cannot be reopened');
    expect(requestReason(freeze)).toBe(reason);
    expect(requestReason(close)).toBe(reason);
  });
});
