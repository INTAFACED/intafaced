'use strict';

// Public enquiry drafts still carry private data (project-state decision PR #5314).
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const test = require('node:test');
const { createDraftStorage } = require('./outreach-draft-storage.js');
const { CAPABILITY, STORAGE_KEY, createIntake, validDraft } = require('./outreach-intake.js');

function tab() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

// Catches: a valid response for a different enquiry passes the schema but must never become the visible draft.
test('resume requires the original submission and an unexpired continuation', async () => {
  const storage = tab();
  const receipt = {
    submissionId: webcrypto.randomUUID(),
    revision: 1,
    capturedAt: new Date().toISOString(),
    continuationExpiresAt: new Date(Date.now() + 3600000).toISOString(),
  };
  const contact = { name: 'Visitor', email: 'visitor@example.test', interests: ['academy'], marketingOptIn: false };
  const other = { ...receipt, contact, submissionId: webcrypto.randomUUID(), questionnaires: [], completedAt: null };
  assert.ok(validDraft(other));
  const options = { storage, crypto: webcrypto, encode: btoa, now: Date.now };
  const intake = createIntake({ ...options, send: async (method) => ({ ok: true, data: method === 'capture' ? receipt : other }) });
  await assert.rejects(intake.capture(contact), /invalid_response/);
  assert.equal(intake.state.draft, null);
  assert.equal(intake.state.local.receipt.submissionId, receipt.submissionId);
  const { capture, continuationToken } = intake.state.local;
  assert.match(continuationToken, CAPABILITY);
  assert.equal(Buffer.from(continuationToken, 'base64url').length, 32);
  assert.notEqual(continuationToken, capture.requestId);

  const denied = createIntake({ ...options, send: async () => ({ ok: false, message: 'ops.crm.continuation_invalid' }) });
  await assert.rejects(denied.resume(), /ops.crm.continuation_invalid/);
  assert.equal(denied.state.draft, null);
  const expired = createIntake({ ...options, now: () => Date.parse(receipt.continuationExpiresAt) });
  assert.equal(expired.state.local, null);
  assert.equal(storage.getItem(STORAGE_KEY), null);
});

// Catches: queued writes can restore a forgotten capability, and failed deletion can falsely report success.
test('forget waits for pending writes and reports denied removal', async () => {
  const session = tab();
  const storage = await createDraftStorage({ session, storageKey: STORAGE_KEY, crypto: webcrypto, now: Date.now });
  const write = storage.setItem(STORAGE_KEY, '{}');
  await Promise.all([write, storage.removeItem(STORAGE_KEY)]);
  assert.equal(session.getItem(STORAGE_KEY), null);
  await storage.setItem(STORAGE_KEY, '{}');
  session.removeItem = () => {
    throw new Error('Storage removal denied');
  };
  await assert.rejects(storage.removeItem(STORAGE_KEY), /draft_storage_unavailable/);
  assert.equal(storage.getItem(STORAGE_KEY), '{}');
});

// Catches: the page can expose the continuation outside the storage adapter even with a valid request.
test('the page keeps continuations out of public URLs, logs and local storage', () => {
  const page = readFileSync(join(__dirname, '../../../journey.js'), 'utf8');
  assert.doesNotMatch(page, /localStorage|console\.|analytics|continuationToken.*(?:query|href)/);
});

// Catches: a late database open could overwrite the active tab's draft after recovery already fell back.
test('a blocked open preserves the tab and closes a late connection without touching drafts', async () => {
  const session = tab();
  session.setItem(STORAGE_KEY, 'pending');
  let closed = false;
  const request = {
    result: {
      close() {
        closed = true;
      },
      transaction: () => assert.fail('Late connection accessed saved drafts'),
    },
  };
  const pending = createDraftStorage({ session, storageKey: STORAGE_KEY, crypto: webcrypto, indexedDB: { open: () => request } });
  request.onblocked();
  const storage = await pending;
  assert.equal(storage.persistentAvailable, false);
  request.onsuccess();
  assert.ok(closed);
  assert.equal(storage.getItem(STORAGE_KEY), 'pending');
  assert.equal(session.getItem(STORAGE_KEY), 'pending');
});
