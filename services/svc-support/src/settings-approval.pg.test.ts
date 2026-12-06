import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { SqlAttachmentSettingsBook } from './attachment-settings.js';
import { SqlContactBook } from './contact-channels.js';
import { SqlMacroBook } from './desk-macros.js';
import { SqlHelpCentreBook } from './help-centre.js';
import { RequestForms, SqlFormsStore } from './request-forms.js';
import { SqlResponseTargetBook } from './response-targets.js';

/**
 * Migration 20261203033413_settings_approval_audit.sql against Postgres: every desk settings log
 * stores approved_by + approval_id, and Postgres CHECK constraints refuse self-approval or half-null pairs.
 */

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', 'drizzle', f), 'utf8'));

const LEAD = '33333333-3333-4333-8333-333333333333';
const FOUNDER = '99999999-0000-4000-8000-00000000f0f0';
const AT = '2026-12-03T03:00:00.000Z';

let db: TestDatabase | undefined;

beforeAll(async () => {
  const url = process.env.TEST_DATABASE_URL?.trim();
  if (!url) throw new Error('TEST_DATABASE_URL is required (database name must end with _test)');
  db = await createTestDatabase({ service: 'support', url, migrations });
}, 60_000);

afterAll(async () => {
  await db?.drop();
}, 30_000);

describe('settings approval audit columns in Postgres (#6509)', () => {
  it('stores approved_by and approval_id across all desk settings audit tables', async () => {
    const sql = db!.sql;
    const contact = new SqlContactBook(sql);
    await contact.set({
      changes: { email: 'help@example.test' },
      expectedRevision: 0,
      by: LEAD,
      reason: 'Contact',
      at: AT,
      approval: { approvedBy: FOUNDER, approvalId: 'apr-contact' },
    });
    expect(await sql`SELECT set_by, approved_by, approval_id FROM support.contact_channel_log`).toEqual([
      { set_by: LEAD, approved_by: FOUNDER, approval_id: 'apr-contact' },
    ]);

    const attachments = new SqlAttachmentSettingsBook(sql);
    await attachments.set({
      changes: { maxBytes: 1_000_000 },
      expectedRevision: 0,
      by: LEAD,
      reason: 'Attachments',
      at: AT,
      approval: { approvedBy: FOUNDER, approvalId: 'apr-attach' },
    });
    expect(await sql`SELECT set_by, approved_by, approval_id FROM support.attachment_settings_log`).toEqual([
      { set_by: LEAD, approved_by: FOUNDER, approval_id: 'apr-attach' },
    ]);

    const helpCentre = new SqlHelpCentreBook(sql);
    await helpCentre.set({
      changes: { languages: ['en'] },
      expectedRevision: 0,
      by: LEAD,
      reason: 'Help centre',
      at: AT,
      approval: { approvedBy: FOUNDER, approvalId: 'apr-hc' },
    });
    expect(await sql`SELECT set_by, approved_by, approval_id FROM support.help_centre_log`).toEqual([
      { set_by: LEAD, approved_by: FOUNDER, approval_id: 'apr-hc' },
    ]);

    await sql`INSERT INTO support.kb_article_versions (id, version, title_key, body_key, audience) VALUES ('kb-tr', 1, 'support.kb.tr.title', 'support.kb.tr.body', 'public')`;
    await helpCentre.setTranslation({
      articleId: 'kb-tr',
      version: 1,
      language: 'en',
      state: 'translated',
      clientRequestId: 'tr-req-1',
      by: LEAD,
      reason: 'Help centre translation',
      at: AT,
      approval: { approvedBy: FOUNDER, approvalId: 'apr-hc-tr' },
    });
    expect(await sql`SELECT set_by, approved_by, approval_id FROM support.help_centre_translation_log`).toEqual([
      { set_by: LEAD, approved_by: FOUNDER, approval_id: 'apr-hc-tr' },
    ]);

    const forms = new RequestForms(new SqlFormsStore(sql), { forms: 5, fields: 10 }, () => AT);
    await forms.defineField({ id: 'device', label: 'Device', kind: 'text', expectedRevision: 0, reason: 'Field' }, LEAD, {
      approvedBy: FOUNDER,
      approvalId: 'apr-field',
    });
    expect(await sql`SELECT actor_id, approved_by, approval_id FROM support.request_definition_log`).toEqual([
      { actor_id: LEAD, approved_by: FOUNDER, approval_id: 'apr-field' },
    ]);

    const sla = new SqlResponseTargetBook(sql);
    await sla.save({
      firstReplyMinutes: 30,
      active: true,
      expectedRevision: 0,
      by: LEAD,
      reason: 'SLA',
      at: AT,
      approval: { approvedBy: FOUNDER, approvalId: 'apr-sla' },
    });
    expect(await sql`SELECT set_by, approved_by, approval_id FROM support.sla_policy_log`).toEqual([
      { set_by: LEAD, approved_by: FOUNDER, approval_id: 'apr-sla' },
    ]);

    const macros = new SqlMacroBook(sql);
    await macros.put({
      title: 'Greeting',
      shortcode: 'hi',
      folder: null,
      body: 'Hello.',
      expectedRevision: 0,
      actorId: LEAD,
      reason: 'Macro',
      at: AT,
      approval: { approvedBy: FOUNDER, approvalId: 'apr-macro' },
    });
    expect(await sql`SELECT actor_id, approved_by, approval_id FROM support.desk_macro_log`).toEqual([
      { actor_id: LEAD, approved_by: FOUNDER, approval_id: 'apr-macro' },
    ]);
  });

  it('Postgres CHECK constraints refuse self-approval and half-null approval columns', async () => {
    const sql = db!.sql;
    await expect(
      sql`INSERT INTO support.contact_channel_log (key, fingerprint, revision_after, before, after, set_by, reason, approved_by, approval_id, set_at)
          VALUES ('support.contact:r99', 'fp', 100, '{}', '{}', ${LEAD}, 'Self', ${LEAD}, 'apr-self', ${AT})`,
    ).rejects.toThrow(/contact_channel_log_approval_ck/);

    await expect(
      sql`INSERT INTO support.request_definition_log (kind, id, revision, definition, actor_id, reason, approved_by, approval_id, at)
          VALUES ('field', 'x', 9, '{}', ${LEAD}, 'Half', ${FOUNDER}, NULL, ${AT})`,
    ).rejects.toThrow(/request_definition_log_approval_ck/);

    await expect(
      sql`INSERT INTO support.request_definition_log (kind, id, revision, definition, actor_id, reason, approved_by, approval_id, at)
          VALUES ('field', 'y', 10, '{}', ${LEAD}, 'Half2', NULL, 'apr-only', ${AT})`,
    ).rejects.toThrow(/request_definition_log_approval_ck/);
  });
});
