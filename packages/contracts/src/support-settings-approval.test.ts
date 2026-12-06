import { describe, expect, it } from 'vitest';
import {
  supportAttachmentSettingsSetPayloadHash,
  supportContactSetPayloadHash,
  supportHelpCentreSetPayloadHash,
  supportHelpCentreTranslationSetPayloadHash,
  supportMacroSavePayloadHash,
  supportRequestFieldDefinePayloadHash,
  supportRequestFormDefinePayloadHash,
  supportResponseTargetsSavePayloadHash,
} from './support-settings-approval.js';

describe('support settings approval payload hashes', () => {
  const sha = /^sha256:[0-9a-f]{64}$/;

  it('produces sha256 hashes that distinguish absent, null and changed values', () => {
    const a = supportContactSetPayloadHash({ email: 'help@example.test', expectedRevision: 0, reason: 'Set inbox' });
    const b = supportContactSetPayloadHash({ email: ' help@example.test ', expectedRevision: 0, reason: ' Set inbox ' });
    const cleared = supportContactSetPayloadHash({ email: null, expectedRevision: 0, reason: 'Set inbox' });
    const other = supportContactSetPayloadHash({ phone: '+1 555 010 0199', expectedRevision: 0, reason: 'Set inbox' });
    expect(a).toMatch(sha);
    expect(a).toBe(b);
    expect(a).not.toBe(cleared);
    expect(cleared).not.toBe(other);
  });

  it('is independent of key order in nested parent maps', () => {
    const first = supportRequestFieldDefinePayloadHash({
      id: 'sub',
      label: 'Sub',
      kind: 'choice',
      options: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ],
      parent: { fieldId: 'top', allowed: { one: ['a'], two: ['b'] } },
      expectedRevision: 0,
      reason: 'Add field',
    });
    const reordered = supportRequestFieldDefinePayloadHash({
      id: 'sub',
      label: 'Sub',
      kind: 'choice',
      options: [
        { value: 'a', label: 'A' },
        { value: 'b', label: 'B' },
      ],
      parent: { fieldId: 'top', allowed: { two: ['b'], one: ['a'] } },
      expectedRevision: 0,
      reason: 'Add field',
    });
    expect(first).toBe(reordered);
  });

  it('binds every settings action to its own hash', () => {
    expect(supportAttachmentSettingsSetPayloadHash({ maxBytes: 100, expectedRevision: 0, reason: 'r' })).toMatch(sha);
    expect(supportHelpCentreSetPayloadHash({ published: true, expectedRevision: 0, reason: 'r' })).toMatch(sha);
    expect(
      supportHelpCentreTranslationSetPayloadHash({
        articleId: 'a',
        version: 1,
        language: 'en',
        state: 'translated',
        clientRequestId: 'key-1234',
        reason: 'r',
      }),
    ).toMatch(sha);
    expect(
      supportRequestFormDefinePayloadHash({
        id: 'f',
        name: 'Form',
        fields: [{ fieldId: 'x', required: true }],
        expectedRevision: 0,
        reason: 'r',
      }),
    ).toMatch(sha);
    expect(supportResponseTargetsSavePayloadHash({ firstReplyMinutes: 30, active: true, expectedRevision: 0, reason: 'r' })).toMatch(sha);
    expect(
      supportMacroSavePayloadHash({
        title: 'Hi',
        shortcode: 'hi',
        folder: null,
        body: 'Hello',
        expectedRevision: 0,
        reason: 'r',
      }),
    ).toMatch(sha);
  });
});
