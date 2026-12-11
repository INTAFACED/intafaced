import { describe, expect, it } from 'vitest';
import { verificationItem } from './work-items.js';

const USER = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-10-23T12:00:00.000Z');

describe('identity verification work item', () => {
  it('asks nothing with no record until the person has asked for the bank account or a card, then once, keyed by the account', () => {
    expect(verificationItem(USER, null, NOW)).toBeNull();
    expect(verificationItem(USER, null, NOW, { asked: true })).toEqual({
      id: `verification:${USER}`,
      kind: 'verification',
      source: 'identity',
      severity: 'action',
      titleKey: 'identity.verification.start',
      link: '/verification',
    });
  });
});
