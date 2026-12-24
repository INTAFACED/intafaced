import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Sql } from 'postgres';
import { markOutreachOutboxDirty } from './notification-worker.js';
import { z } from 'zod';
import type { OutreachAddInterestsInput } from '@intafaced/contracts';
import {
  crmWorkflowAuditSchema,
  crmAttributionSchema,
  crmSourceMappingSchema,
  crmCampaignSchema,
  crmCampaignWriteInputSchema,
  crmSourceMappingWriteInputSchema,
  crmMetricsInputSchema,
  crmMetricsSchema,
} from '@intafaced/contracts/crm-workflows';
import { outreachAddInterestsInputSchema } from '@intafaced/contracts/outreach-interests';
import { transaction, type Queryable } from '@intafaced/db';
import type {
  CrmActivity,
  CrmListInput,
  CrmOpportunity,
  OutreachCaptureInput,
  OutreachContinuationInput,
  OutreachQuestionnaireInput,
  OutreachDraft,
} from '@intafaced/contracts';
import {
  crmActivitySchema,
  crmContactSchema,
  crmListInputSchema,
  crmOpportunityPageSchema,
  crmOpportunitySchema,
  crmOrganisationSchema,
  crmSubmissionSchema,
  crmTaskSchema,
  outreachCaptureInputSchema,
  outreachCaptureReceiptSchema,
  outreachContinuationInputSchema,
  outreachDraftSchema,
  outreachQuestionnaireInputSchema,
} from '@intafaced/contracts/outreach-crm';
import { nextReviewAt, OutreachError, outreachConfigSchema, type OutreachConfig } from './config.js';
import { OutreachPrivacy, privacyReadLock, withPrivacySnapshot, assertSubmissionWritable, assertRequestNotErased } from './privacy.js';
import type { ArchivePublisher } from './archive-publication.js';
import { createOutreachNotificationClient, type OutreachNotificationPort } from './notification-client.js';

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : Number(a > b)))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const fingerprint = (value: unknown) => hash(canonical(value));
function normalizeIds<
  T extends {
    requestId?: string;
    submissionId?: string;
    opportunityId?: string;
    ownerUserId?: string;
    id?: string;
    contactId?: string;
    campaignId?: string;
    sourceContactId?: string;
    targetContactId?: string;
    taskId?: string;
    subjectId?: string;
  },
>(input: T): T {
  for (const field of [
    'requestId',
    'submissionId',
    'opportunityId',
    'ownerUserId',
    'id',
    'contactId',
    'campaignId',
    'sourceContactId',
    'targetContactId',
    'taskId',
    'subjectId',
  ] as const) {
    const value = input[field];
    if (value !== undefined) input[field] = value.toLowerCase();
  }
  return input;
}
const sameHash = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const uuidSchema = z.string().guid();
const cursorSchema = z.object({ at: z.string().datetime({ offset: true }), id: uuidSchema }).strict();
type SubmissionRow = { id: string; contact_id: string; capability_hash: string; expires_at: Date; revision: number; record: unknown };

export class OutreachCrm {
  readonly privacy: OutreachPrivacy;
  constructor(
    private readonly sql: Sql | null,
    private readonly configuration: unknown,
    private readonly now: () => Date = () => new Date(),
    notify: OutreachNotificationPort = createOutreachNotificationClient({ s2s: undefined }),
    archivePublisher?: ArchivePublisher,
  ) {
    this.privacy = new OutreachPrivacy(sql, configuration, notify, now, archivePublisher);
  }
  private configured(): { sql: Sql; config: OutreachConfig } {
    if (!this.sql) throw new OutreachError('ops.crm.storage_unconfigured');
    const parsed = outreachConfigSchema.safeParse(this.configuration);
    if (!parsed.success) throw new OutreachError('ops.crm.configuration_unverified');
    return { sql: this.sql, config: parsed.data };
  }
  private async write<T>(
    fn: (tx: Queryable, config: OutreachConfig) => Promise<T>,
    isolation: 'read committed' | 'repeatable read' = 'read committed',
  ): Promise<T> {
    const { sql, config } = this.configured();
    try {
      if (isolation === 'repeatable read') return await withPrivacySnapshot(sql, (tx) => fn(tx, config));
      return await transaction(
        sql,
        async (tx) => {
          await privacyReadLock(tx);
          return fn(tx, config);
        },
        { isolation },
      );
    } catch (error) {
      if (error instanceof OutreachError || (error instanceof Error && error.name === 'ZodError')) throw error;
      throw new OutreachError('ops.crm.storage_unavailable');
    }
  }
  private async publicRate(abuseKey: string): Promise<void> {
    const attempts = await this.write(async (tx) => this.rate(tx, abuseKey));
    if (attempts > 30) throw new OutreachError('ops.crm.rate_limited');
  }
  private async rate(tx: Queryable, abuseKey: string): Promise<number> {
    if (!abuseKey) throw new OutreachError('ops.crm.abuse_context_unavailable');
    const key = hash(abuseKey);
    const window = new Date(Math.floor(this.now().getTime() / 60000) * 60000);
    const rows = await tx`INSERT INTO ops.crm_rate_windows(key_hash,window_start,attempts) VALUES (${key},${window},1)
      ON CONFLICT(key_hash,window_start) DO UPDATE SET attempts=ops.crm_rate_windows.attempts+1 RETURNING attempts`;
    return Number(rows[0]?.attempts);
  }
  private async lockRequest(tx: Queryable, id: string, prospect = false): Promise<void> {
    await tx`SELECT pg_advisory_xact_lock(hashtext('ops.crm.request:' || ${id}))`;
    await assertRequestNotErased(tx, id, prospect);
    if ((await tx`SELECT 1 FROM ops.crm_privacy_requests WHERE request_id=${id}`).length)
      throw new OutreachError('ops.crm.idempotency_conflict');
  }
  private async replay(tx: Queryable, requestId: string, actor: string, operation: string, input: unknown): Promise<unknown | null> {
    const rows = await tx`SELECT actor_key,operation,fingerprint,result FROM ops.crm_requests WHERE request_id=${requestId}`;
    const row = rows[0];
    if (!row) return null;
    if (row.actor_key !== actor || row.operation !== operation || row.fingerprint !== fingerprint(input))
      throw new OutreachError('ops.crm.idempotency_conflict');
    return row.result;
  }
  private async remember(
    tx: Queryable,
    requestId: string,
    actor: string,
    operation: string,
    input: unknown,
    result: unknown,
    submissionId: string | null,
  ): Promise<void> {
    await tx`INSERT INTO ops.crm_requests(request_id,actor_key,operation,fingerprint,result,submission_id)
      VALUES (${requestId},${actor},${operation},${fingerprint(input)},${tx.json(JSON.parse(JSON.stringify(result)))},${submissionId})`;
  }
  private async authenticate(tx: Queryable, input: OutreachContinuationInput): Promise<SubmissionRow> {
    await assertSubmissionWritable(tx, input.submissionId);
    const rows = await tx<SubmissionRow[]>`SELECT * FROM ops.crm_submissions WHERE id=${input.submissionId} FOR UPDATE`;
    const row = rows[0];
    if (!row || !sameHash(row.capability_hash, hash(input.continuationToken)) || new Date(row.expires_at).getTime() <= this.now().getTime())
      throw new OutreachError('ops.crm.continuation_invalid');
    return row;
  }
  private draft(row: SubmissionRow): OutreachDraft {
    const { contactId: _contactId, ...submission } = crmSubmissionSchema.parse(row.record);
    return outreachDraftSchema.parse({ ...submission, continuationExpiresAt: new Date(row.expires_at).toISOString() });
  }
  async capture(raw: OutreachCaptureInput, abuseKey: string) {
    const input = normalizeIds(outreachCaptureInputSchema.parse(raw));
    await this.publicRate(abuseKey);
    return this.write(async (tx, config) => {
      await this.lockRequest(tx, input.requestId, true);
      const previous = await tx`SELECT submission_id FROM ops.crm_requests WHERE request_id=${input.requestId}`;
      if (previous[0]) {
        await this.authenticate(tx, { submissionId: String(previous[0].submission_id), continuationToken: input.continuationToken });
        const replay = await this.replay(tx, input.requestId, 'prospect', 'capture', { ...input, continuationToken: undefined });
        return outreachCaptureReceipt(replay);
      }
      const submissionId = randomUUID(),
        contactId = randomUUID();
      const at = this.now().toISOString();
      const expires = new Date(this.now().getTime() + config.continuationTtlSeconds * 1000).toISOString();
      const organisationId = input.contact.organisationName ? randomUUID() : null;
      const contact = crmContactSchema.parse({
        id: contactId,
        name: input.contact.name,
        email: input.contact.email,
        emailEvidence: { status: 'unverified' },
        organisationIds: organisationId ? [organisationId] : [],
        interests: input.contact.interests,
        platformIdentity: null,
        createdAt: at,
        updatedAt: at,
      });
      await tx`INSERT INTO ops.crm_contacts(id,record) VALUES (${contactId},${tx.json(contact)})`;
      if (organisationId) {
        const org = crmOrganisationSchema.parse({
          id: organisationId,
          name: input.contact.organisationName,
          website: null,
          countries: input.contact.country ? [input.contact.country] : [],
          createdAt: at,
        });
        await tx`INSERT INTO ops.crm_organisations(id,record) VALUES (${organisationId},${tx.json(org)})`;
        await tx`INSERT INTO ops.crm_contact_organisations(contact_id,organisation_id) VALUES (${contactId},${organisationId})`;
      }
      const submission = crmSubmissionSchema.parse({
        submissionId,
        contactId,
        revision: 1,
        contact: input.contact,
        questionnaires: [],
        capturedAt: at,
        completedAt: null,
      });
      const attribution = await this.captureAttribution(tx, input.sourceKey, at);
      await tx`INSERT INTO ops.crm_submissions(id,contact_id,capability_hash,expires_at,revision,record,original_contact,attribution)
        VALUES (${submissionId},${contactId},${hash(input.continuationToken)},${expires},1,${tx.json(submission)},${tx.json(input.contact)},${this.json(tx, attribution)})`;
      const dueAt = nextReviewAt(this.now(), config);
      for (const audience of input.contact.interests) {
        const opportunity = crmOpportunitySchema.parse({
          id: randomUUID(),
          contactId,
          organisationId,
          submissionId,
          audience,
          stage: 'new',
          ownerUserId: config.initialOwnerUserId,
          revision: 1,
          nextAction: { description: 'Review enquiry', dueAt },
          closedDisposition: null,
          closingEvidenceRef: null,
          createdAt: at,
          updatedAt: at,
          ...(audience === 'investor' ? { indicativeContribution: { status: 'undecided' } } : {}),
        });
        await tx`INSERT INTO ops.crm_opportunities(id,submission_id,contact_id,organisation_id,audience,stage,owner_user_id,revision,created_at,record)
          VALUES (${opportunity.id},${submissionId},${contactId},${organisationId},${audience},'new',${opportunity.ownerUserId},1,${at},${tx.json(opportunity)})`;
        await this.task(tx, opportunity);
        await this.activity(tx, opportunity.id, { kind: 'system', jobId: submissionId }, 'assigned', null, config.initialOwnerUserId);
      }
      await tx`INSERT INTO ops.crm_outbox(id,business_key,submission_id,kind,status,payload,created_at,updated_at,error_code)
        VALUES (${randomUUID()},${`acknowledgement:${submissionId}`},${submissionId},'enquiry_acknowledgement','unconfigured',${tx.json({ contactId, audiences: input.contact.interests, marketingPermission: input.contact.marketingOptIn })},${at},${at},'ops.crm.notification_unconfigured')`;
      markOutreachOutboxDirty();
      const receipt = { submissionId, revision: 1, capturedAt: at, continuationExpiresAt: expires };
      await this.remember(tx, input.requestId, 'prospect', 'capture', { ...input, continuationToken: undefined }, receipt, submissionId);
      return receipt;
    });
  }
  async resume(raw: OutreachContinuationInput, abuseKey: string) {
    const input = normalizeIds(outreachContinuationInputSchema.parse(raw));
    await this.publicRate(abuseKey);
    return this.write(async (tx) => {
      return this.draft(await this.authenticate(tx, input));
    });
  }
  async answer(raw: OutreachQuestionnaireInput, abuseKey: string) {
    const input = normalizeIds(outreachQuestionnaireInputSchema.parse(raw));
    await this.publicRate(abuseKey);
    return this.write(async (tx) => {
      await this.lockRequest(tx, input.requestId, true);
      const row = await this.authenticate(tx, input);
      const businessInput = { ...input, continuationToken: undefined };
      const replay = await this.replay(tx, input.requestId, `prospect:${row.id}`, 'answer', businessInput);
      if (replay !== null) return outreachDraftSchema.parse(replay);
      const old = crmSubmissionSchema.parse(row.record);
      if (old.revision !== input.expectedRevision) throw new OutreachError('ops.crm.revision_conflict');
      if (!old.contact.interests.includes(input.questionnaire.audience)) throw new OutreachError('ops.crm.audience_not_selected');
      if (old.questionnaires.some((q) => q.audience === input.questionnaire.audience))
        throw new OutreachError('ops.crm.answers_already_preserved');
      const questionnaires = [...old.questionnaires, input.questionnaire];
      const updated = crmSubmissionSchema.parse({
        ...old,
        revision: old.revision + 1,
        questionnaires,
        completedAt: questionnaires.length === old.contact.interests.length ? this.now().toISOString() : null,
      });
      await tx`UPDATE ops.crm_submissions SET revision=${updated.revision},record=${tx.json(updated)},first_completed_at=COALESCE(first_completed_at,${updated.completedAt}::timestamptz) WHERE id=${row.id}`;
      const opportunities =
        await tx`SELECT record FROM ops.crm_opportunities WHERE submission_id=${row.id} AND audience=${input.questionnaire.audience} FOR UPDATE`;
      const opportunity = crmOpportunitySchema.parse(opportunities[0]?.record);
      if (input.questionnaire.audience === 'investor' && opportunity.audience === 'investor')
        await this.saveOpportunity(tx, {
          ...opportunity,
          indicativeContribution: input.questionnaire.answers.indicativeContribution,
          revision: opportunity.revision + 1,
          updatedAt: this.now().toISOString(),
        });
      await this.activity(tx, opportunity.id, { kind: 'prospect', submissionId: row.id }, 'questionnaire_submitted', null, input.requestId);
      const draft = this.draft({ ...row, record: updated });
      await this.remember(tx, input.requestId, `prospect:${row.id}`, 'answer', businessInput, draft, row.id);
      return draft;
    });
  }
  async addInterests(raw: OutreachAddInterestsInput, abuseKey: string) {
    const input = normalizeIds(outreachAddInterestsInputSchema.parse(raw));
    await this.publicRate(abuseKey);
    return this.write(async (tx, config) => {
      await this.lockRequest(tx, input.requestId, true);
      await tx`SELECT pg_advisory_xact_lock(hashtext('ops.crm.contact-merges'))`;
      const row = await this.authenticate(tx, input);
      const businessInput = { ...input, continuationToken: undefined };
      const replay = await this.replay(tx, input.requestId, `prospect:${row.id}`, 'addInterests', businessInput);
      if (replay !== null) return outreachDraftSchema.parse(replay);
      const old = crmSubmissionSchema.parse(row.record);
      if (old.revision !== input.expectedRevision) throw new OutreachError('ops.crm.revision_conflict');
      const additions = input.interests.filter((interest) => !old.contact.interests.includes(interest));
      if (additions.length) {
        const aliases = await tx`SELECT canonical_contact_id FROM ops.crm_contact_aliases WHERE contact_id=${row.contact_id}`;
        const contactId = aliases[0] ? String(aliases[0].canonical_contact_id) : row.contact_id;
        const originals = await tx`SELECT record FROM ops.crm_contacts WHERE id=${row.contact_id}`;
        const organisationId = crmContactSchema.parse(originals[0]?.record).organisationIds[0] ?? null;
        const at = this.now().toISOString();
        for (const audience of additions) {
          const opportunity = crmOpportunitySchema.parse({
            id: randomUUID(),
            contactId,
            organisationId,
            submissionId: row.id,
            audience,
            stage: 'new',
            ownerUserId: config.initialOwnerUserId,
            revision: 1,
            nextAction: { description: 'Review enquiry', dueAt: nextReviewAt(this.now(), config) },
            closedDisposition: null,
            closingEvidenceRef: null,
            createdAt: at,
            updatedAt: at,
            ...(audience === 'investor' ? { indicativeContribution: { status: 'undecided' } } : {}),
          });
          await tx`INSERT INTO ops.crm_opportunities(id,submission_id,contact_id,organisation_id,audience,stage,owner_user_id,revision,created_at,record)
            VALUES (${opportunity.id},${row.id},${contactId},${organisationId},${audience},'new',${opportunity.ownerUserId},1,${at},${tx.json(opportunity)})`;
          await this.task(tx, opportunity);
          await this.activity(tx, opportunity.id, { kind: 'system', jobId: row.id }, 'assigned', null, config.initialOwnerUserId);
        }
        const updated = crmSubmissionSchema.parse({
          ...old,
          revision: old.revision + 1,
          contact: { ...old.contact, interests: [...old.contact.interests, ...additions] },
          completedAt: null,
        });
        await tx`UPDATE ops.crm_submissions SET revision=${updated.revision},record=${tx.json(updated)} WHERE id=${row.id}`;
        row.record = updated;
      }
      const draft = this.draft(row);
      await this.remember(tx, input.requestId, `prospect:${row.id}`, 'addInterests', businessInput, draft, row.id);
      return draft;
    });
  }
  owners() {
    const { config } = this.configured();
    return {
      ownerUserIds: [...config.founders],
      initialOwnerUserId: config.initialOwnerUserId,
      owners: [
        { userId: config.founders[0]!, displayName: 'Nitro' as const },
        { userId: config.founders[1]!, displayName: 'Phantom' as const },
      ] as [{ userId: string; displayName: 'Nitro' }, { userId: string; displayName: 'Phantom' }],
    };
  }
  async listOpportunities(raw: CrmListInput) {
    const input = normalizeIds(crmListInputSchema.parse(raw));
    return this.write(async (tx) => {
      let cursor: { at: string; id: string } | null = null;
      if (input.cursor) {
        try {
          cursor = cursorSchema.parse(JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8')));
        } catch (cause) {
          throw new OutreachError('ops.crm.cursor_invalid', { cause });
        }
      }
      const rows = await tx`SELECT o.record,s.id AS submission_id,s.record->>'completedAt' AS completed_at,
        s.original_contact->>'organisationName' AS organisation_name
        FROM ops.crm_opportunities o JOIN ops.crm_contacts c ON c.id=o.contact_id
        JOIN ops.crm_submissions s ON s.id=o.submission_id
        WHERE (${input.audience ?? null}::text IS NULL OR o.audience=${input.audience ?? null})
        AND (${input.stage ?? null}::text IS NULL OR o.stage=${input.stage ?? null})
        AND (${input.ownerUserId ?? null}::uuid IS NULL OR o.owner_user_id=${input.ownerUserId ?? null}::uuid)
        AND (${input.query ?? null}::text IS NULL OR strpos(lower(c.record->>'name'),lower(${input.query ?? ''}))>0 OR strpos(lower(c.record->>'email'),lower(${input.query ?? ''}))>0
          OR EXISTS(SELECT 1 FROM ops.crm_contact_aliases al JOIN ops.crm_contacts ac ON ac.id=al.contact_id
            WHERE al.canonical_contact_id=o.contact_id
            AND NOT EXISTS(SELECT 1 FROM ops.crm_erasure_intents e WHERE ac.id = ANY(e.contact_ids))
            AND (strpos(lower(ac.record->>'name'),lower(${input.query ?? ''}))>0 OR strpos(lower(ac.record->>'email'),lower(${input.query ?? ''}))>0)))
        AND (${cursor?.at ?? null}::timestamptz IS NULL OR (o.created_at,o.id)<(${cursor?.at ?? null}::timestamptz,${cursor?.id ?? null}::uuid))
        ORDER BY o.created_at DESC,o.id DESC LIMIT ${input.limit + 1}`;
      const items = rows.slice(0, input.limit).map((r) => crmOpportunitySchema.parse(r.record));
      const last = items.at(-1);
      const contactIds = [...new Set(items.map((item) => item.contactId))];
      const contactRows = contactIds.length
        ? await tx`SELECT record FROM ops.crm_contacts WHERE id = ANY(${tx.array(contactIds)}::uuid[])`
        : [];
      const aliasRows =
        input.query && items.length
          ? await tx`SELECT DISTINCT ON (o.id) o.id AS opportunity_id,ac.record->>'name' AS name
            FROM ops.crm_opportunities o JOIN ops.crm_contacts c ON c.id=o.contact_id
            JOIN ops.crm_contact_aliases al ON al.canonical_contact_id=o.contact_id JOIN ops.crm_contacts ac ON ac.id=al.contact_id
            WHERE o.id = ANY(${tx.array(items.map((item) => item.id))}::uuid[])
            AND NOT (strpos(lower(c.record->>'name'),lower(${input.query}))>0 OR strpos(lower(c.record->>'email'),lower(${input.query}))>0)
            AND NOT EXISTS(SELECT 1 FROM ops.crm_erasure_intents e WHERE ac.id = ANY(e.contact_ids))
            AND (strpos(lower(ac.record->>'name'),lower(${input.query}))>0 OR strpos(lower(ac.record->>'email'),lower(${input.query}))>0)
            ORDER BY o.id,al.created_at,ac.id`
          : [];
      return crmOpportunityPageSchema.parse({
        ...(aliasRows.length ? { aliasMatches: aliasRows.map((row) => ({ opportunityId: row.opportunity_id, name: row.name })) } : {}),
        contacts: contactRows.map((row) => crmContactSchema.parse(row.record)),
        submissions: [
          ...new Map(
            rows.slice(0, input.limit).map((row) => [
              row.submission_id,
              {
                submissionId: row.submission_id,
                completedAt: row.completed_at,
                organisationName: row.organisation_name,
              },
            ]),
          ).values(),
        ],
        items,
        nextCursor:
          rows.length > input.limit && last ? Buffer.from(JSON.stringify({ at: last.createdAt, id: last.id })).toString('base64url') : null,
      });
    }, 'repeatable read');
  }
  private async staffMutation<T>(
    actor: string,
    input: { requestId: string },
    operation: string,
    fn: (tx: Queryable, config: OutreachConfig) => Promise<T>,
  ): Promise<T> {
    actor = uuidSchema.parse(actor).toLowerCase();
    return this.write(async (tx, config) => {
      if (!config.founders.includes(actor)) throw new OutreachError('ops.crm.operator_forbidden');
      await this.lockRequest(tx, input.requestId);
      const replay = await this.replay(tx, input.requestId, `operator:${actor}`, operation, input);
      if (replay !== null) return replay as T;
      const result = await fn(tx, config);
      await this.remember(tx, input.requestId, `operator:${actor}`, operation, input, result, null);
      return result;
    });
  }
  private async audit(
    tx: Queryable,
    actor: string,
    requestId: string,
    subjectType: z.infer<typeof crmWorkflowAuditSchema>['subjectType'],
    subjectId: string,
    kind: z.infer<typeof crmWorkflowAuditSchema>['kind'],
    reason: string,
    facts: Record<string, unknown>,
  ) {
    const row = crmWorkflowAuditSchema.parse({
      id: randomUUID(),
      requestId,
      actorUserId: actor.toLowerCase(),
      subjectType,
      subjectId,
      kind,
      reason,
      facts,
      occurredAt: this.now().toISOString(),
    });
    await tx`INSERT INTO ops.crm_workflow_audit(id,request_id,actor_user_id,subject_type,subject_id,kind,occurred_at,record)
      VALUES (${row.id},${requestId},${row.actorUserId},${subjectType},${subjectId},${kind},${row.occurredAt},${this.json(tx, row)})`;
    return row;
  }
  async upsertCampaign(raw: z.infer<typeof crmCampaignWriteInputSchema>, actor: string) {
    const input = normalizeIds(crmCampaignWriteInputSchema.parse(raw));
    return this.staffMutation(actor, input, 'upsertCampaign', async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext('ops.crm.campaign:' || ${input.id}))`;
      const found = await tx`SELECT record FROM ops.crm_campaigns WHERE id=${input.id} FOR UPDATE`;
      const old = found[0] ? crmCampaignSchema.parse(found[0].record) : null;
      if ((old?.revision ?? 0) !== input.expectedRevision) throw new OutreachError('ops.crm.revision_conflict');
      const at = this.now().toISOString();
      const row = crmCampaignSchema.parse({
        id: input.id,
        revision: (old?.revision ?? 0) + 1,
        name: input.name,
        channel: input.channel,
        status: input.status,
        documentRef: input.documentRef,
        providerLinkId: input.providerLinkId,
        createdAt: old?.createdAt ?? at,
        updatedAt: at,
      });
      await tx`INSERT INTO ops.crm_campaigns(id,revision,created_at,record) VALUES (${row.id},${row.revision},${row.createdAt},${this.json(tx, row)}) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,record=excluded.record`;
      await this.audit(tx, actor, input.requestId, 'campaign', row.id, 'campaign_written', input.reason, { previous: old, current: row });
      return row;
    });
  }
  async upsertSourceMapping(raw: z.infer<typeof crmSourceMappingWriteInputSchema>, actor: string) {
    const input = normalizeIds(crmSourceMappingWriteInputSchema.parse(raw));
    return this.staffMutation(actor, input, 'upsertSourceMapping', async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext('ops.crm.source-mapping-writes'))`;
      const campaign = await tx`SELECT id FROM ops.crm_campaigns WHERE id=${input.campaignId} FOR SHARE`;
      if (!campaign[0]) throw new OutreachError('ops.crm.campaign_not_found');
      const found = await tx`SELECT record FROM ops.crm_source_mappings WHERE id=${input.id} FOR UPDATE`;
      const old = found[0] ? crmSourceMappingSchema.parse(found[0].record) : null;
      if ((old?.revision ?? 0) !== input.expectedRevision) throw new OutreachError('ops.crm.revision_conflict');
      if (old && old.sourceKey !== input.sourceKey) throw new OutreachError('ops.crm.source_key_immutable');
      const collision = await tx`SELECT id FROM ops.crm_source_mappings WHERE source_key=${input.sourceKey} AND id<>${input.id}`;
      if (collision[0]) throw new OutreachError('ops.crm.source_key_conflict');
      const at = this.now().toISOString();
      const row = crmSourceMappingSchema.parse({
        id: input.id,
        revision: (old?.revision ?? 0) + 1,
        sourceKey: input.sourceKey,
        campaignId: input.campaignId,
        status: input.status,
        createdAt: old?.createdAt ?? at,
        updatedAt: at,
      });
      await tx`INSERT INTO ops.crm_source_mappings(id,source_key,campaign_id,revision,status,created_at,record) VALUES (${row.id},${row.sourceKey},${row.campaignId},${row.revision},${row.status},${row.createdAt},${this.json(tx, row)}) ON CONFLICT(id) DO UPDATE SET campaign_id=excluded.campaign_id,revision=excluded.revision,status=excluded.status,record=excluded.record`;
      await this.audit(tx, actor, input.requestId, 'source_mapping', row.id, 'source_mapping_written', input.reason, {
        previous: old,
        current: row,
      });
      return row;
    });
  }
  async metrics(raw: z.infer<typeof crmMetricsInputSchema>) {
    const input = normalizeIds(crmMetricsInputSchema.parse(raw));
    return this.write(async (tx) => {
      const observedAt = this.now().toISOString();
      const filtered = tx`SELECT o.id,o.submission_id,o.contact_id,o.audience,o.stage,s.record AS submission,s.attribution FROM ops.crm_opportunities o JOIN ops.crm_submissions s ON s.id=o.submission_id
        WHERE (${input.audience ?? null}::text IS NULL OR o.audience=${input.audience ?? null}) AND (${input.stage ?? null}::text IS NULL OR o.stage=${input.stage ?? null}) AND (${input.ownerUserId ?? null}::uuid IS NULL OR o.owner_user_id=${input.ownerUserId ?? null}::uuid)
        AND (${input.campaignId ?? null}::uuid IS NULL OR (s.attribution->'campaign'->>'id')::uuid=${input.campaignId ?? null}::uuid) AND (${input.sourceKey ?? null}::text IS NULL OR s.attribution->>'sourceHint'=${input.sourceKey ?? null})
        AND (${input.capturedFrom ?? null}::timestamptz IS NULL OR (s.record->>'capturedAt')::timestamptz>=${input.capturedFrom ?? null}::timestamptz) AND (${input.capturedBefore ?? null}::timestamptz IS NULL OR (s.record->>'capturedAt')::timestamptz<${input.capturedBefore ?? null}::timestamptz)`;
      const totals =
        await tx`WITH filtered AS (${filtered}) SELECT count(*)::int AS opportunities,count(DISTINCT submission_id)::int AS submissions,count(DISTINCT contact_id)::int AS contacts,count(DISTINCT submission_id) FILTER(WHERE submission->>'completedAt' IS NULL)::int AS incomplete,
        (SELECT count(*)::int FROM ops.crm_tasks t JOIN filtered f ON f.id=t.opportunity_id WHERE t.status='pending' AND t.due_at<${observedAt}::timestamptz) AS overdue,
        (SELECT count(*)::int FROM ops.crm_interactions i JOIN filtered f ON f.id=i.opportunity_id WHERE i.kind='call_invited') AS invitations,
        (SELECT count(*)::int FROM ops.crm_interactions i JOIN filtered f ON f.id=i.opportunity_id WHERE i.kind='call_booked') AS bookings FROM filtered`;
      const audiences =
        await tx`WITH filtered AS (${filtered}) SELECT audience,count(*)::int AS count FROM filtered GROUP BY audience ORDER BY audience`;
      const stages =
        await tx`WITH filtered AS (${filtered}) SELECT audience,stage,count(*)::int AS count FROM filtered GROUP BY audience,stage ORDER BY audience,stage`;
      const sources =
        await tx`WITH filtered AS (${filtered}) SELECT attribution->>'sourceHint' AS source_key,attribution->'campaign'->>'id' AS campaign_id,count(*)::int AS count FROM filtered GROUP BY source_key,campaign_id ORDER BY count DESC,source_key NULLS LAST,campaign_id NULLS LAST LIMIT 201`;
      const row = totals[0]!;
      return crmMetricsSchema.parse({
        observedAt,
        totals: {
          opportunities: row.opportunities,
          submissions: row.submissions,
          canonicalContacts: row.contacts,
          incompleteSubmissions: row.incomplete,
          overdueTasks: row.overdue,
          manualCallInvitations: row.invitations,
          manualCallBookings: row.bookings,
        },
        byAudience: audiences.map((r) => ({ audience: r.audience, count: r.count })),
        byStage: stages.map((r) => ({ audience: r.audience, stage: r.stage, count: r.count })),
        bySource: sources
          .slice(0, 200)
          .map((r) => ({ sourceKey: r.source_key ?? null, campaignId: r.campaign_id ?? null, count: r.count })),
        sourceGroupsTruncated: sources.length > 200,
      });
    }, 'repeatable read');
  }

  private json(tx: Queryable, value: unknown) {
    return tx.json(JSON.parse(JSON.stringify(value)));
  }
  private async captureAttribution(tx: Queryable, sourceKey: string | undefined, capturedAt: string) {
    const rows = sourceKey
      ? await tx`SELECT m.record AS mapping,c.record AS campaign FROM ops.crm_source_mappings m JOIN ops.crm_campaigns c ON c.id=m.campaign_id WHERE m.source_key=${sourceKey} AND m.status='active' FOR SHARE OF m,c`
      : [];
    const mapping = rows[0] ? crmSourceMappingSchema.parse(rows[0].mapping) : null;
    const campaign = rows[0] ? crmCampaignSchema.parse(rows[0].campaign) : null;
    const resolved = mapping && campaign?.status === 'active';
    return crmAttributionSchema.parse({
      sourceHint: sourceKey ?? null,
      sourceMappingId: resolved ? mapping.id : null,
      sourceMappingRevision: resolved ? mapping.revision : null,
      campaign: resolved
        ? {
            id: campaign.id,
            revision: campaign.revision,
            name: campaign.name,
            channel: campaign.channel,
            documentRef: campaign.documentRef,
            providerLinkId: campaign.providerLinkId,
          }
        : null,
      recipientLinkage: 'unknown',
      capturedAt,
    });
  }

  private async saveOpportunity(tx: Queryable, raw: unknown): Promise<CrmOpportunity> {
    const row = crmOpportunitySchema.parse(raw);
    await tx`UPDATE ops.crm_opportunities SET contact_id=${row.contactId},stage=${row.stage},owner_user_id=${row.ownerUserId},revision=${row.revision},record=${tx.json(row)} WHERE id=${row.id}`;
    return row;
  }
  private async task(
    tx: Queryable,
    opportunity: CrmOpportunity,
    audit?: { actor: string; requestId: string; reason: string },
  ): Promise<void> {
    const previous =
      await tx`SELECT id,record,kind FROM ops.crm_tasks WHERE opportunity_id=${opportunity.id} AND (kind='next_action' OR ${opportunity.stage === 'closed'}) FOR UPDATE`;
    for (const p of previous) {
      const row = crmTaskSchema.parse(p.record);
      if (row.status === 'pending') {
        await tx`UPDATE ops.crm_tasks SET status='cancelled',revision=revision+1,record=${tx.json({ ...row, status: 'cancelled', updatedAt: this.now().toISOString() })} WHERE id=${row.id}`;
        if (audit)
          await this.audit(tx, audit.actor, audit.requestId, 'task', row.id, 'task_transitioned', audit.reason, {
            from: 'pending',
            to: 'cancelled',
            opportunityId: opportunity.id,
            cause: opportunity.stage === 'closed' ? 'opportunity_closed' : 'next_action_replaced',
          });
      }
    }
    if (opportunity.nextAction) {
      const task = crmTaskSchema.parse({
        id: randomUUID(),
        opportunityId: opportunity.id,
        ownerUserId: opportunity.ownerUserId,
        ...opportunity.nextAction,
        status: 'pending',
        updatedAt: this.now().toISOString(),
      });
      await tx`INSERT INTO ops.crm_tasks(id,opportunity_id,record,kind,created_at,due_at,owner_user_id,status) VALUES (${task.id},${opportunity.id},${tx.json(task)},'next_action',${task.updatedAt},${task.dueAt},${task.ownerUserId},${task.status})`;
      if (audit)
        await this.audit(tx, audit.actor, audit.requestId, 'task', task.id, 'task_created', audit.reason, {
          kind: 'next_action',
          opportunityId: opportunity.id,
          task,
        });
    }
  }
  private async activity(
    tx: Queryable,
    opportunityId: string,
    actor: CrmActivity['actor'],
    kind: CrmActivity['kind'],
    note: string | null,
    referenceId: string | null,
  ): Promise<CrmActivity> {
    const rows = await tx`SELECT COALESCE(MAX(sequence),0)+1 AS sequence FROM ops.crm_activities WHERE opportunity_id=${opportunityId}`;
    const activity = crmActivitySchema.parse({
      id: randomUUID(),
      opportunityId,
      sequence: Number(rows[0]?.sequence),
      kind,
      actor,
      note,
      referenceId,
      occurredAt: this.now().toISOString(),
    });
    await tx`INSERT INTO ops.crm_activities(id,opportunity_id,sequence,record) VALUES (${activity.id},${opportunityId},${activity.sequence},${tx.json(activity)})`;
    return activity;
  }
}
function outreachCaptureReceipt(value: unknown) {
  return outreachCaptureReceiptSchema.parse(value);
}
