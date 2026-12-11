import type { P2pDelistReason } from '@intafaced/contracts';
import {
  CASH_RELEASE_MAX_SECONDS,
  CASH_RELEASE_MIN_SECONDS,
  CASH_TEXT_MAX,
  NOTE_FORBIDDEN_MAX_WORDS,
  NOTE_FORBIDDEN_WORD_MAX,
  NOTE_GUIDANCE_MAX,
  SETTLEMENT_WINDOW_MAX_SECONDS,
  SETTLEMENT_WINDOW_MIN_SECONDS,
} from '@intafaced/contracts/p2p-procedures';
import { P2pError } from './p2p-service.js';
import type { Sql } from 'postgres';
import { isSupportedFiat } from '@intafaced/config';
import {
  ANY_COUNTRY,
  InstrumentError,
  fingerprintDetails,
  methodIdKey,
  normaliseCountry,
  normaliseMethodId,
  parseFieldSpecs,
  pickSchema,
  takeRefused,
  validateDetails,
  type FieldSpec,
  type InstrumentDetails,
  type MethodCashRules,
  type MethodNoteRules,
  type MethodSchema,
  type MethodSettlement,
} from './instruments.js';
import { unwiredHolderNameRule, type HolderNameRule } from './holder-name.js';
import { recordSwallowed, withSpan } from './tracing.js';
import { P2P_COPY, resolveP2pCopy } from './user-copy.js';
import {
  instrumentDetailsAad,
  isSealedInstrumentDetails,
  parseOpenedInstrumentDetails,
  type InstrumentKeyProvider,
} from './instrument-key-provider.js';

export interface InstrumentServiceOptions {
  retentionDays?: number | null;
  keyProvider?: InstrumentKeyProvider | null;
  holderNames?: HolderNameRule;
}

export type ViewerRole = 'owner' | 'counterparty' | 'moderator' | 'other';

export interface DenialSink {
  readonly pending: PendingDenial[];
}

export interface PendingDenial {
  instrumentId?: string;
  ownerId?: string;
  viewerId: string;
  viewerRole: ViewerRole;
  tradeId?: string | null;
  reason: string;
}

export interface InstrumentHeader {
  id: string;
  ownerId: string;
  methodId: string;
  country: string;
  fiatCurrency: string;
  label: string;
  fingerprint: string;
  status: 'active' | 'removed';
  createdAt: Date;
  updatedAt: Date;
  removedAt: Date | null;
}

export interface RevealedInstrument extends InstrumentHeader {
  details: InstrumentDetails;
  loggedAt: Date;
}

export interface TradeInstrumentView {
  tradeId: string;
  instrumentId: string;
  ownerId: string;
  methodId: string;
  country: string;
  fiatCurrency: string;
  label: string;
  details: InstrumentDetails;
  fields: ReadonlyArray<{ readonly key: string; readonly label: string }>;
  fingerprint: string;
  attachedAt: Date;
  loggedAt: Date;
  payeeChange: { readonly kind: 'changed' | 'removed' } | null;
}

export interface AccessLogEntry {
  id: string;
  instrumentId: string | null;
  ownerId: string | null;
  viewerId: string;
  viewerRole: ViewerRole;
  tradeId: string | null;
  outcome: 'revealed' | 'denied';
  denyReason: string | null;
  at: Date;
}

interface InstrumentRow {
  id: string;
  owner_id: string;
  method_id: string;
  country: string;
  fiat_currency: string;
  label: string;
  details: Record<string, string> | null;
  fingerprint: string;
  status: 'active' | 'removed';
  created_at: Date;
  updated_at: Date;
  removed_at: Date | null;
}

export type DelistReason = P2pDelistReason;

interface SchemaRow {
  method_id: string;
  country: string;
  label: string;
  fields: unknown;
  enabled: boolean;
  instant: boolean;
  settlement_window_seconds: number | null;
  note_rules: unknown;
  cash_rules: unknown;
}

const DISCLOSABLE_STATUSES = ['escrowed', 'fiat_sent', 'disputed'] as const;

export function assertInstrumentListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new InstrumentError(resolveP2pCopy(P2P_COPY.instrumentListLimitUnset), 'p2p.instrument_list_limit_unset');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new InstrumentError(resolveP2pCopy(P2P_COPY.instrumentListLimitUnset), 'p2p.instrument_list_limit_unset');
  }
  return Math.min(200, n);
}

export function assertMethodSchemaListLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new InstrumentError(resolveP2pCopy(P2P_COPY.methodSchemaListLimitUnset), 'p2p.method_schema_list_limit_unset');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new InstrumentError(resolveP2pCopy(P2P_COPY.methodSchemaListLimitUnset), 'p2p.method_schema_list_limit_unset');
  }
  return Math.min(200, n);
}

export function assertAccessLogLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new InstrumentError(resolveP2pCopy(P2P_COPY.accessLogLimitUnset), 'p2p.access_log_limit_unset');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new InstrumentError(resolveP2pCopy(P2P_COPY.accessLogLimitUnset), 'p2p.access_log_limit_unset');
  }
  return Math.min(500, n);
}

export function assertPurgeExpiredSnapshotsLimit(limit: number | undefined): number {
  if (limit === undefined || typeof limit !== 'number' || !Number.isFinite(limit)) {
    throw new InstrumentError(resolveP2pCopy(P2P_COPY.purgeSnapshotsLimitUnset), 'p2p.purge_snapshots_limit_unset');
  }
  const n = Math.floor(limit);
  if (n < 1) {
    throw new InstrumentError(resolveP2pCopy(P2P_COPY.purgeSnapshotsLimitUnset), 'p2p.purge_snapshots_limit_unset');
  }
  return Math.min(5_000, n);
}

export class InstrumentService {
  private readonly retentionDays: number | null;
  private readonly keyProvider: InstrumentKeyProvider | null;
  private readonly holderNames: HolderNameRule;

  constructor(
    private readonly sql: Sql,
    options: InstrumentServiceOptions = {},
  ) {
    this.retentionDays = options.retentionDays ?? null;
    this.keyProvider = options.keyProvider ?? null;
    this.holderNames = options.holderNames ?? unwiredHolderNameRule();
  }

  private async assertOwnName(schema: MethodSchema, ownerId: string, details: InstrumentDetails): Promise<void> {
    const holder = schema.fields.find((field) => field.holderName === true);
    if (!holder) return;
    const name = details[holder.key];
    if (name === undefined) throw new InstrumentError(`"${holder.label}" is required`, 'p2p.instrument_field_missing', holder.key);
    await this.holderNames.assertOwnName(ownerId, name);
  }

  private detailsForStore(instrumentId: string, ownerId: string, details: InstrumentDetails): InstrumentDetails {
    if (!this.keyProvider) return details;
    const sealed = this.keyProvider.seal(JSON.stringify(details), instrumentDetailsAad(instrumentId, ownerId));
    return Object.freeze({ _sealed: sealed });
  }

  private detailsFromStore(instrumentId: string, ownerId: string, stored: Record<string, string> | null): InstrumentDetails {
    if (stored == null) throw notFound(instrumentId);
    if (!isSealedInstrumentDetails(stored)) return Object.freeze({ ...stored });
    if (!this.keyProvider) {
      throw new P2pError(resolveP2pCopy(P2P_COPY.instrumentKmsRequired), 'p2p.instrument_kms_required');
    }
    const plain = this.keyProvider.open(stored._sealed, instrumentDetailsAad(instrumentId, ownerId));
    return parseOpenedInstrumentDetails(plain);
  }

  async registerMethodSchema(input: {
    methodId: string;
    country: string;
    label: string;
    fields: unknown;
    enabled?: boolean;
    settlement?: MethodSettlement;
    noteRules?: MethodNoteRules | null;
    cashRules?: MethodCashRules | null;
  }): Promise<MethodSchema> {
    const methodId = normaliseMethodId(input.methodId);
    const country = normaliseCountry(input.country);
    const label = input.label.trim();
    if (label.length === 0) {
      throw new InstrumentError('A method schema needs a display label', 'p2p.instrument_schema_invalid');
    }
    const fields = parseFieldSpecs(input.fields);
    const settlement = input.settlement === undefined ? null : parseSettlement(input.settlement);
    const instant = settlement?.instant ?? true;
    const windowSeconds = settlement && !settlement.instant ? settlement.windowSeconds : null;
    const writeNotes = input.noteRules !== undefined;
    const noteRules = input.noteRules ? parseNoteRules(input.noteRules) : null;
    const writeCash = input.cashRules !== undefined;
    const cashRules = input.cashRules ? parseCashRules(input.cashRules) : null;

    const writeEnabled = input.enabled !== undefined;
    const rows = await this.sql<SchemaRow[]>`
      INSERT INTO p2p.payment_method_schemas (
        method_id, country, label, fields, enabled, instant, settlement_window_seconds, note_rules, cash_rules
      )
      VALUES (
        ${methodId}, ${country}, ${label}, ${this.sql.json(fields as never)}, ${input.enabled ?? true}, ${instant}, ${windowSeconds},
        ${noteRules === null ? null : this.sql.json(noteRules as never)}, ${cashRules === null ? null : this.sql.json(cashRules as never)}
      )
      ON CONFLICT (method_id, country) DO UPDATE SET
        label = EXCLUDED.label,
        fields = EXCLUDED.fields,
        note_rules = CASE WHEN ${writeNotes}::boolean THEN EXCLUDED.note_rules ELSE payment_method_schemas.note_rules END,
        cash_rules = CASE WHEN ${writeCash}::boolean THEN EXCLUDED.cash_rules ELSE payment_method_schemas.cash_rules END,
        instant = CASE WHEN ${settlement !== null}::boolean THEN EXCLUDED.instant ELSE payment_method_schemas.instant END,
        settlement_window_seconds = CASE
          WHEN ${settlement !== null}::boolean THEN EXCLUDED.settlement_window_seconds
          ELSE payment_method_schemas.settlement_window_seconds
        END,
        enabled = CASE
          WHEN ${writeEnabled}::boolean THEN EXCLUDED.enabled
          ELSE payment_method_schemas.enabled
        END,
        -- A register that switches the method on brings it back: the retirement reason goes with it.
        delist_reason = CASE WHEN ${writeEnabled}::boolean AND EXCLUDED.enabled THEN NULL ELSE payment_method_schemas.delist_reason END,
        delisted_at = CASE WHEN ${writeEnabled}::boolean AND EXCLUDED.enabled THEN NULL ELSE payment_method_schemas.delisted_at END,
        updated_at = now()
      -- A live method is switched off only by setMethodSchemaEnabled, which records why; a register cannot do it.
      WHERE NOT (payment_method_schemas.enabled AND ${input.enabled === false}::boolean)
      RETURNING *
    `;
    if (!rows[0]) {
      throw new InstrumentError(
        'A live payment method is retired with a reason through setEnabled, not by registering it switched off',
        'p2p.delist_reason_required',
      );
    }
    return toSchema(rows[0]);
  }

  async listMethodSchemas(
    filter: { country?: string; methodId?: string; includeDisabled?: boolean; limit?: number } = {},
  ): Promise<MethodSchema[]> {
    const lim = assertMethodSchemaListLimit(filter.limit);
    const country = filter.country ? normaliseCountry(filter.country) : null;
    const methodId = filter.methodId ? normaliseMethodId(filter.methodId) : null;

    const rows = await this.sql<SchemaRow[]>`
      SELECT * FROM p2p.payment_method_schemas
       WHERE (${filter.includeDisabled === true}::boolean OR enabled = true)
         AND (${methodId}::text IS NULL OR method_id = ${methodId})
         AND (${country}::text IS NULL OR country IN (${country ?? ANY_COUNTRY}, ${ANY_COUNTRY}))
       ORDER BY method_id ASC, country ASC
       LIMIT ${lim}
    `;
    if (rows.length === 0 && filter.includeDisabled !== true) {
      await this.refuseIfRegistryEmpty();
    }
    return rows.map(toSchema);
  }

  async setMethodSchemaEnabled(methodId: string, country: string, enabled: boolean, reason?: DelistReason): Promise<MethodSchema> {
    if (!enabled && !reason) throw new InstrumentError('Retiring a payment method needs a reason', 'p2p.delist_reason_required');
    const why = enabled ? null : (reason ?? null);
    const rows = await this.sql<SchemaRow[]>`
      UPDATE p2p.payment_method_schemas
         SET enabled = ${enabled},
             delist_reason = ${why},
             delisted_at = CASE WHEN ${enabled}::boolean THEN NULL ELSE now() END,
             updated_at = now()
       WHERE method_id = ${normaliseMethodId(methodId)} AND country = ${normaliseCountry(country)}
      RETURNING *
    `;
    if (!rows[0]) throw new InstrumentError(`No schema for "${methodId}" in ${country}`, 'p2p.instrument_method_unknown');
    return toSchema(rows[0]);
  }

  private async schemaFor(methodId: string, country: string): Promise<MethodSchema> {
    const schema = await this.lookupSchema(methodId, country);

    if (!schema) {
      throw emptyRegistry();
    }
    if (!schema.enabled) {
      throw new InstrumentError(`Payment method "${methodId}" is not currently accepted in ${country}`, 'p2p.instrument_method_disabled');
    }
    return schema;
  }

  private async lookupSchema(methodId: string, country: string): Promise<MethodSchema | null> {
    const rows = await this.sql<SchemaRow[]>`
      SELECT * FROM p2p.payment_method_schemas
       WHERE method_id = ${methodId} AND country IN (${country}, ${ANY_COUNTRY})
    `;
    return pickSchema(rows.map(toSchema), methodId, country);
  }

  async createInstrument(input: {
    ownerId: string;
    methodId: string;
    country: string;
    fiatCurrency: string;
    label?: string;
    details: unknown;
    instrumentId: string;
  }): Promise<InstrumentHeader> {
    const instrumentId = typeof input.instrumentId === 'string' ? input.instrumentId.trim() : '';
    if (!instrumentId) {
      throw new InstrumentError('instrumentId is required; adding an instrument does not mint one', 'p2p.instrument_id_required');
    }

    const methodId = normaliseMethodId(input.methodId);
    const country = normaliseCountry(input.country);
    if (country === ANY_COUNTRY) {
      throw new InstrumentError('An instrument must name a real country', 'p2p.instrument_country_invalid');
    }

    const fiatCurrency = input.fiatCurrency.trim().toUpperCase();
    if (!isSupportedFiat(fiatCurrency)) {
      throw new InstrumentError(`Fiat currency "${fiatCurrency}" is not enabled`, 'p2p.instrument_field_invalid', 'fiatCurrency');
    }

    const schema = await this.schemaFor(methodId, country);
    const details = validateDetails(schema, input.details);
    await this.assertOwnName(schema, input.ownerId, details);
    const fingerprint = fingerprintDetails(methodId, country, details);
    const stored = this.detailsForStore(instrumentId, input.ownerId, details);

    try {
      const rows = await this.sql<InstrumentRow[]>`
        INSERT INTO p2p.payment_instruments (id, owner_id, method_id, country, fiat_currency, label, details, fingerprint, status)
        VALUES (
          ${instrumentId}, ${input.ownerId}, ${methodId}, ${country}, ${fiatCurrency},
          ${(input.label ?? '').trim().slice(0, 120)}, ${this.sql.json(stored as never)}, ${fingerprint}, 'active'
        )
        RETURNING *
      `;
      return toHeader(rows[0]!);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new InstrumentError(
          `You already have an active ${methodId} destination for ${fiatCurrency} — remove it before adding another`,
          'p2p.instrument_slot_taken',
        );
      }
      throw err;
    }
  }

  async updateInstrument(input: { instrumentId: string; ownerId: string; label?: string; details?: unknown }): Promise<InstrumentHeader> {
    const current = await this.ownedInstrument(input.instrumentId, input.ownerId);

    let details: InstrumentDetails | null = null;
    let fingerprint = current.fingerprint;

    if (input.details !== undefined) {
      const schema = await this.schemaFor(current.method_id, current.country);
      details = validateDetails(schema, input.details);
      await this.assertOwnName(schema, input.ownerId, details);
      fingerprint = fingerprintDetails(current.method_id, current.country, details);
    }
    const stored = details === null ? current.details : this.detailsForStore(input.instrumentId, input.ownerId, details);

    const rows = await this.sql<InstrumentRow[]>`
      UPDATE p2p.payment_instruments
         SET label = ${input.label === undefined ? current.label : input.label.trim().slice(0, 120)},
             details = ${this.sql.json(stored as never)},
             fingerprint = ${fingerprint},
             updated_at = now()
       WHERE id = ${input.instrumentId} AND owner_id = ${input.ownerId} AND status = 'active'
      RETURNING *
    `;
    if (!rows[0]) throw notFound(input.instrumentId);
    return toHeader(rows[0]);
  }

  async removeInstrument(input: { instrumentId: string; ownerId: string }, db: Sql = this.sql): Promise<InstrumentHeader> {
    const rows = await db<InstrumentRow[]>`
      UPDATE p2p.payment_instruments
         SET status = 'removed', details = NULL, removed_at = now(), updated_at = now()
       WHERE id = ${input.instrumentId} AND owner_id = ${input.ownerId} AND status = 'active'
      RETURNING *
    `;
    if (!rows[0]) throw notFound(input.instrumentId);
    return toHeader(rows[0]);
  }

  /**
   * The owner's own list. **Headers only — no field values, ever.**
   *
   * There is no "masked last four" here on purpose. A mask is still the data,
   * it is served on a path that is not access-logged, and it is one refactor
   * away from being the whole value. The owner tells two destinations apart by
   * the label they chose; seeing the numbers is `reveal`, and `reveal` is
   * logged like every other read.
   */
  async listInstruments(ownerId: string, includeRemoved = false, limit?: number): Promise<InstrumentHeader[]> {
    const lim = assertInstrumentListLimit(limit);
    const rows = await this.sql<InstrumentRow[]>`
      SELECT * FROM p2p.payment_instruments
       WHERE owner_id = ${ownerId}
         AND (${includeRemoved}::boolean OR status = 'active')
       ORDER BY created_at DESC
       LIMIT ${lim}
    `;
    return rows.map(toHeader);
  }

  async retiredMethod(methodId: string): Promise<{ reason: DelistReason; delistedAt: Date } | null> {
    const rows = await this.sql<Array<{ enabled: boolean; delist_reason: DelistReason | null; delisted_at: Date | null }>>`
      SELECT enabled, delist_reason, delisted_at FROM p2p.payment_method_schemas WHERE method_id = ${methodIdKey(methodId)}
       ORDER BY delisted_at DESC NULLS LAST
    `;
    if (rows.length === 0 || rows.some((row) => row.enabled)) return null;
    const latest = rows[0];
    return latest?.delist_reason && latest.delisted_at ? { reason: latest.delist_reason, delistedAt: latest.delisted_at } : null;
  }

  async enabledMethodKeys(): Promise<ReadonlySet<string>> {
    const rows = await this.sql<Array<{ method_id: string }>>`
      SELECT DISTINCT method_id FROM p2p.payment_method_schemas WHERE enabled = true
    `;
    return new Set(rows.map((r) => methodIdKey(r.method_id)));
  }

  async liveMethodKeys(
    ownerId: string,
    fiatCurrency: string,
    opts: { db?: Sql; exceptInstrumentId?: string } = {},
  ): Promise<ReadonlySet<string>> {
    const fiat = fiatCurrency.trim().toUpperCase();
    const db = opts.db ?? this.sql;
    const except = opts.exceptInstrumentId;
    const rows = await db<Array<{ method_id: string }>>`
      SELECT DISTINCT i.method_id
        FROM p2p.payment_instruments i
        JOIN p2p.payment_method_schemas s
          ON s.method_id = i.method_id
         AND s.enabled = true
         AND (s.country = i.country OR s.country = ${ANY_COUNTRY})
       WHERE i.owner_id = ${ownerId}
         AND i.fiat_currency = ${fiat}
         AND i.status = 'active'
         ${except === undefined ? db`` : db`AND i.id <> ${except}`}
    `;
    return new Set(rows.map((r) => methodIdKey(r.method_id)));
  }

  async cashMethods(methodIds: readonly string[], db: Sql = this.sql): Promise<ReadonlySet<string>> {
    const keys = [...new Set(methodIds.map((id) => methodIdKey(id)))];
    if (keys.length === 0) return new Set();
    const rows = await db<Array<{ method_id: string }>>`
      SELECT DISTINCT method_id FROM p2p.payment_method_schemas
       WHERE enabled = true AND cash_rules IS NOT NULL AND method_id = ANY(${keys})
    `;
    return new Set(rows.map((row) => methodIdKey(row.method_id)));
  }

  async boardSettlements(methodIds: readonly string[], db: Sql = this.sql): Promise<ReadonlyMap<string, MethodSettlement>> {
    const keys = [...new Set(methodIds.map((id) => methodIdKey(id)))];
    const out = new Map<string, MethodSettlement>();
    if (keys.length === 0) return out;
    const rows = await db<Array<{ method_id: string; any_blank: boolean; longest: number | null }>>`
      SELECT method_id, bool_or(settlement_window_seconds IS NULL) AS any_blank, max(settlement_window_seconds) AS longest
        FROM p2p.payment_method_schemas
       WHERE enabled = true AND NOT instant AND method_id = ANY(${keys})
       GROUP BY method_id
    `;
    for (const row of rows) {
      out.set(methodIdKey(row.method_id), { instant: false, windowSeconds: row.any_blank ? null : Number(row.longest) });
    }
    return out;
  }

  async revealOwn(input: { instrumentId: string; viewerId: string }): Promise<RevealedInstrument> {
    return withSpan('p2p.instrument.revealOwn', async () => {
      const rows = await this.sql<Array<InstrumentRow & { logged_at: Date }>>`
        WITH src AS (
          SELECT * FROM p2p.payment_instruments
           WHERE id = ${input.instrumentId} AND owner_id = ${input.viewerId} AND status = 'active'
        ),
        logged AS (
          INSERT INTO p2p.instrument_access_log (instrument_id, owner_id, viewer_id, viewer_role, trade_id, outcome)
          SELECT src.id, src.owner_id, ${input.viewerId}, 'owner', NULL, 'revealed' FROM src
          RETURNING id, at
        )
        SELECT src.*, logged.at AS logged_at FROM src, logged
      `;

      const row = rows[0];
      if (!row) {
        await this.logDenied({ viewerId: input.viewerId, viewerRole: 'other', reason: 'not_the_owner' });
        throw notFound(input.instrumentId);
      }
      return { ...toHeader(row), details: this.detailsFromStore(row.id, row.owner_id, row.details), loggedAt: row.logged_at };
    });
  }

  async revealOwnMasked(input: { instrumentId: string; viewerId: string }): Promise<RevealedInstrument> {
    const revealed = await this.revealOwn(input);
    const schema = await this.lookupSchema(revealed.methodId, revealed.country);
    const holders = new Set((schema?.fields ?? []).filter((field) => field.holderName === true).map((field) => field.key));
    const details: Record<string, string> = {};
    for (const [key, value] of Object.entries(revealed.details)) details[key] = holders.has(key) ? value : maskedValue(value);
    return { ...revealed, details };
  }

  async accessLogFor(ownerId: string, limit?: number): Promise<AccessLogEntry[]> {
    const lim = assertAccessLogLimit(limit);
    const rows = await this.sql<
      Array<{
        id: string;
        instrument_id: string | null;
        owner_id: string | null;
        viewer_id: string;
        viewer_role: ViewerRole;
        trade_id: string | null;
        outcome: 'revealed' | 'denied';
        deny_reason: string | null;
        at: Date;
      }>
    >`
      SELECT * FROM p2p.instrument_access_log
       WHERE owner_id = ${ownerId}
       ORDER BY at DESC
       LIMIT ${lim}
    `;
    return rows.map((r) => ({
      id: r.id,
      instrumentId: r.instrument_id,
      ownerId: r.owner_id,
      viewerId: r.viewer_id,
      viewerRole: r.viewer_role,
      tradeId: r.trade_id,
      outcome: r.outcome,
      denyReason: r.deny_reason,
      at: r.at,
    }));
  }

  async duringTake<T>(run: (sink: DenialSink) => Promise<T>): Promise<T> {
    const sink: DenialSink = { pending: [] };
    try {
      return await run(sink);
    } finally {
      for (const denial of sink.pending) await this.logDenied(denial);
    }
  }

  async attachToTrade(
    tx: Sql,
    input: { tradeId: string; sellerId: string; takerId: string; methodId: string; fiatCurrency: string; sink: DenialSink },
  ): Promise<{ instrumentId: string; fingerprint: string; settlement: MethodSettlement; cashReleaseSeconds: number | null }> {
    const methodId = methodIdKey(input.methodId);
    const rows = await tx<InstrumentRow[]>`
      SELECT * FROM p2p.payment_instruments i
       WHERE i.owner_id = ${input.sellerId}
         AND i.method_id = ${methodId}
         AND i.fiat_currency = ${input.fiatCurrency}
         AND i.status = 'active'
         AND EXISTS (
           SELECT 1 FROM p2p.payment_method_schemas s
            WHERE s.method_id = i.method_id
              AND s.enabled = true
              AND (s.country = i.country OR s.country = ${ANY_COUNTRY})
         )
    `;

    const instrument = rows[0];
    if (!instrument) {
      await this.refuseTake({ takerId: input.takerId, sellerId: input.sellerId, tradeId: input.tradeId, sink: input.sink });
      throw takeRefused();
    }

    await tx`
      INSERT INTO p2p.trade_payment_instruments (
        trade_id, instrument_id, owner_id, method_id, country, fiat_currency, label, details, fingerprint
      )
      VALUES (
        ${input.tradeId}, ${instrument.id}, ${instrument.owner_id}, ${instrument.method_id}, ${instrument.country},
        ${instrument.fiat_currency}, ${instrument.label}, ${tx.json(instrument.details as never)}, ${instrument.fingerprint}
      )
      ON CONFLICT (trade_id) DO NOTHING
    `;

    const [profile] = await tx<Array<{ instant: boolean; settlement_window_seconds: number | null; cash_release: number | null }>>`
      SELECT instant, settlement_window_seconds, (cash_rules->>'releaseWindowSeconds')::integer AS cash_release
        FROM p2p.payment_method_schemas
       WHERE method_id = ${instrument.method_id} AND enabled = true AND country IN (${instrument.country}, ${ANY_COUNTRY})
       ORDER BY (country = ${ANY_COUNTRY}) ASC
       LIMIT 1
    `;
    return {
      instrumentId: instrument.id,
      fingerprint: instrument.fingerprint,
      settlement: profile ? settlementOf(profile) : { instant: true },
      cashReleaseSeconds: profile?.cash_release ?? null,
    };
  }

  async refuseTake(input: { takerId: string; sellerId: string; tradeId?: string; sink: DenialSink }): Promise<never> {
    input.sink.pending.push({
      ownerId: input.sellerId,
      viewerId: input.takerId,
      viewerRole: 'other',
      tradeId: null,
      reason: 'take_refused',
    });
    throw takeRefused();
  }

  async revealForTrade(input: { tradeId: string; viewerId: string; isModerator?: boolean }): Promise<TradeInstrumentView> {
    return withSpan('p2p.instrument.revealForTrade', async () => {
      const context = await this.sql<
        Array<{
          trade_id: string;
          instrument_id: string;
          owner_id: string;
          status: string;
          seller_id: string;
          buyer_id: string;
          purged_at: Date | null;
          dispute_status: string | null;
          original_terms_claimed_at: Date | null;
          method_id: string;
          country: string;
        }>
      >`
        SELECT tpi.trade_id, tpi.instrument_id, tpi.owner_id, tpi.purged_at, tpi.method_id, tpi.country,
               t.status, t.seller_id, t.buyer_id, t.original_terms_claimed_at, d.status AS dispute_status
          FROM p2p.trade_payment_instruments tpi
          JOIN p2p.p2p_trades t ON t.id = tpi.trade_id
          LEFT JOIN p2p.p2p_disputes d ON d.trade_id = tpi.trade_id
         WHERE tpi.trade_id = ${input.tradeId}
      `;

      const ctx = context[0];
      if (!ctx) {
        await this.logDenied({
          viewerId: input.viewerId,
          viewerRole: 'other',
          tradeId: null,
          reason: 'no_instrument_on_trade',
        });
        throw notFound(input.tradeId);
      }

      const decision = decideRole(ctx, input.viewerId, input.isModerator === true);

      if (decision.role === null) {
        await this.logDenied({
          instrumentId: ctx.instrument_id,
          ownerId: ctx.owner_id,
          viewerId: input.viewerId,
          viewerRole: 'other',
          tradeId: ctx.trade_id,
          reason: decision.reason,
        });
        throw notFound(input.tradeId);
      }

      if (ctx.original_terms_claimed_at === null) {
        await this.logDenied({
          instrumentId: ctx.instrument_id,
          ownerId: ctx.owner_id,
          viewerId: input.viewerId,
          viewerRole: decision.role,
          tradeId: ctx.trade_id,
          reason: 'original_terms_unproven',
        });
        throw new P2pError(
          'Original escrow terms are unproven; the legacy pay-to snapshot is preserved without disclosure',
          'p2p.escrow_terms_unproven',
        );
      }

      let labels: ReadonlyArray<{ readonly key: string; readonly label: string }> = [];
      try {
        labels = (await this.lookupSchema(ctx.method_id, ctx.country))?.fields.map((f) => ({ key: f.key, label: f.label })) ?? [];
      } catch (err) {
        recordSwallowed('p2p.instrument.reveal_labels', err);
      }

      const rows = await this.sql<
        Array<{
          trade_id: string;
          instrument_id: string;
          owner_id: string;
          method_id: string;
          country: string;
          fiat_currency: string;
          label: string;
          details: Record<string, string>;
          fingerprint: string;
          attached_at: Date;
          logged_at: Date;
          current_fingerprint: string | null;
          current_status: string | null;
        }>
      >`
        WITH src AS (
          SELECT tpi.trade_id, tpi.instrument_id, tpi.owner_id, tpi.method_id, tpi.country,
                 tpi.fiat_currency, tpi.label, tpi.details, tpi.fingerprint, tpi.attached_at,
                 pi.fingerprint AS current_fingerprint, pi.status AS current_status
            FROM p2p.trade_payment_instruments tpi
            JOIN p2p.p2p_trades t ON t.id = tpi.trade_id
            LEFT JOIN p2p.payment_instruments pi ON pi.id = tpi.instrument_id
           WHERE tpi.trade_id = ${input.tradeId}
             AND tpi.details IS NOT NULL
             AND t.status IN ('escrowed', 'fiat_sent', 'disputed')
             AND t.original_terms_claimed_at IS NOT NULL
        ),
        logged AS (
          INSERT INTO p2p.instrument_access_log (instrument_id, owner_id, viewer_id, viewer_role, trade_id, outcome)
          SELECT src.instrument_id, src.owner_id, ${input.viewerId}, ${decision.role}, src.trade_id, 'revealed' FROM src
          RETURNING id, at
        )
        SELECT src.*, logged.at AS logged_at FROM src, logged
      `;

      const row = rows[0];
      if (!row) {
        await this.logDenied({
          instrumentId: ctx.instrument_id,
          ownerId: ctx.owner_id,
          viewerId: input.viewerId,
          viewerRole: decision.role,
          tradeId: ctx.trade_id,
          reason: 'escrow_not_held',
        });
        throw notFound(input.tradeId);
      }

      const details = this.detailsFromStore(row.instrument_id, row.owner_id, row.details);
      return {
        tradeId: row.trade_id,
        instrumentId: row.instrument_id,
        ownerId: row.owner_id,
        methodId: row.method_id,
        country: row.country,
        fiatCurrency: row.fiat_currency,
        label: row.label,
        details,
        fields: labelledFields(labels, Object.keys(details)),
        fingerprint: row.fingerprint,
        attachedAt: row.attached_at,
        loggedAt: row.logged_at,
        payeeChange: payeeChangeOf(row),
      };
    });
  }

  async purgeExpiredSnapshots(limit?: number): Promise<{ purged: number }> {
    const lim = assertPurgeExpiredSnapshotsLimit(limit);
    if (this.retentionDays == null) {
      throw new InstrumentError(
        'P2P_INSTRUMENT_RETENTION_DAYS is unset — refusing rather than inventing 90d',
        'p2p.instrument_retention_unset',
      );
    }
    const rows = await this.sql<Array<{ trade_id: string }>>`
      UPDATE p2p.trade_payment_instruments
         SET details = NULL, purged_at = now()
       WHERE trade_id IN (
         SELECT tp.trade_id
           FROM p2p.trade_payment_instruments tp
           JOIN p2p.p2p_trades t ON t.id = tp.trade_id
          WHERE tp.purged_at IS NULL
            AND t.resolution IS NOT NULL
            AND t.resolved_at < now() - ${`${this.retentionDays} days`}::interval
          ORDER BY tp.attached_at ASC
          LIMIT ${lim}
       )
      RETURNING trade_id
    `;
    return { purged: rows.length };
  }

  private async refuseIfRegistryEmpty(): Promise<void> {
    const enabled = await this.enabledMethodKeys();
    if (enabled.size === 0) throw emptyRegistry();
  }

  private async ownedInstrument(instrumentId: string, ownerId: string): Promise<InstrumentRow> {
    const rows = await this.sql<InstrumentRow[]>`
      SELECT * FROM p2p.payment_instruments WHERE id = ${instrumentId} AND owner_id = ${ownerId} AND status = 'active'
    `;
    if (!rows[0]) throw notFound(instrumentId);
    return rows[0];
  }

  private async logDenied(input: PendingDenial): Promise<void> {
    try {
      await this.sql`
        INSERT INTO p2p.instrument_access_log (instrument_id, owner_id, viewer_id, viewer_role, trade_id, outcome, deny_reason)
        VALUES (
          ${input.instrumentId ?? null}, ${input.ownerId ?? null}, ${input.viewerId}, ${input.viewerRole},
          ${input.tradeId ?? null}, 'denied', ${input.reason}
        )
      `;
    } catch (err) {
      // Swallowed on purpose, recorded on purpose — see the doc comment.
      recordSwallowed('p2p.instrument.log_denied', err);
    }
  }
}

function decideRole(
  ctx: { status: string; seller_id: string; buyer_id: string; dispute_status: string | null; purged_at: Date | null },
  viewerId: string,
  isModerator: boolean,
): { role: ViewerRole; reason?: undefined } | { role: null; reason: string } {
  const live = (DISCLOSABLE_STATUSES as readonly string[]).includes(ctx.status);

  if (ctx.seller_id === viewerId) {
    return live ? { role: 'owner' } : { role: null, reason: 'escrow_not_held' };
  }
  if (ctx.buyer_id === viewerId) {
    return live ? { role: 'counterparty' } : { role: null, reason: 'escrow_not_held' };
  }
  if (isModerator) {
    if (ctx.status === 'disputed' && ctx.dispute_status === 'open') return { role: 'moderator' };
    return { role: null, reason: 'moderator_without_open_dispute' };
  }
  return { role: null, reason: 'not_a_party' };
}

function labelledFields(
  labels: ReadonlyArray<{ readonly key: string; readonly label: string }>,
  keys: readonly string[],
): ReadonlyArray<{ readonly key: string; readonly label: string }> {
  const present = new Set(keys);
  const named = labels.filter((field) => present.has(field.key));
  const known = new Set(named.map((field) => field.key));
  return [...named, ...keys.filter((key) => !known.has(key)).map((key) => ({ key, label: key }))];
}

function payeeChangeOf(row: {
  fingerprint: string;
  current_fingerprint: string | null;
  current_status: string | null;
}): TradeInstrumentView['payeeChange'] {
  if (row.current_status === 'removed') return { kind: 'removed' };
  if (row.current_fingerprint !== null && row.current_fingerprint !== row.fingerprint) return { kind: 'changed' };
  return null;
}

function toHeader(row: InstrumentRow): InstrumentHeader {
  return {
    id: row.id,
    ownerId: row.owner_id,
    methodId: row.method_id,
    country: row.country,
    fiatCurrency: row.fiat_currency,
    label: row.label,
    fingerprint: row.fingerprint,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    removedAt: row.removed_at,
  };
}

function toSchema(row: SchemaRow): MethodSchema {
  let fields: FieldSpec[];
  try {
    fields = parseFieldSpecs(row.fields);
  } catch (err) {
    const why = err instanceof InstrumentError ? err.message : String(err);
    throw new InstrumentError(
      `The stored field list for "${row.method_id}" in ${row.country} is not one this service can accept: ${why}`,
      'p2p.instrument_schema_invalid',
    );
  }

  return {
    methodId: row.method_id,
    country: row.country,
    label: row.label,
    fields,
    enabled: row.enabled,
    settlement: settlementOf(row),
    kind: row.cash_rules == null ? 'transfer' : 'cash_in_person',
    noteRules: row.note_rules == null ? null : storedNoteRules(row.note_rules as MethodNoteRules),
    cashRules: row.cash_rules == null ? null : storedCashRules(row.cash_rules as MethodCashRules),
  };
}

function settlementOf(row: { instant: boolean; settlement_window_seconds: number | null }): MethodSettlement {
  return row.instant ? { instant: true } : { instant: false, windowSeconds: row.settlement_window_seconds ?? null };
}

function parseSettlement(input: MethodSettlement): MethodSettlement {
  if (input.instant) return { instant: true };
  const window = input.windowSeconds;
  if (window !== null && (!Number.isInteger(window) || window < SETTLEMENT_WINDOW_MIN_SECONDS || window > SETTLEMENT_WINDOW_MAX_SECONDS)) {
    throw new InstrumentError(
      `A settlement window is a whole number of seconds from ${SETTLEMENT_WINDOW_MIN_SECONDS} to ${SETTLEMENT_WINDOW_MAX_SECONDS}`,
      'p2p.instrument_schema_invalid',
    );
  }
  return { instant: false, windowSeconds: window };
}

function storedNoteRules(row: MethodNoteRules): MethodNoteRules {
  return { guidance: String(row.guidance), forbidden: Array.isArray(row.forbidden) ? row.forbidden.map(String) : [] };
}

function storedCashRules(row: MethodCashRules): MethodCashRules {
  return { meetingGuidance: String(row.meetingGuidance), proof: String(row.proof), releaseWindowSeconds: Number(row.releaseWindowSeconds) };
}

function parseNoteRules(input: MethodNoteRules): MethodNoteRules {
  const guidance = typeof input?.guidance === 'string' ? input.guidance.trim() : '';
  const forbidden = Array.isArray(input?.forbidden) ? input.forbidden.map((word) => (typeof word === 'string' ? word.trim() : '')) : null;
  if (
    guidance.length === 0 ||
    guidance.length > NOTE_GUIDANCE_MAX ||
    forbidden === null ||
    forbidden.length > NOTE_FORBIDDEN_MAX_WORDS ||
    forbidden.some((word) => word.length === 0 || word.length > NOTE_FORBIDDEN_WORD_MAX)
  ) {
    throw new InstrumentError(
      `Payment-note rules need guidance of 1 to ${NOTE_GUIDANCE_MAX} characters and at most ${NOTE_FORBIDDEN_MAX_WORDS} forbidden words of 1 to ${NOTE_FORBIDDEN_WORD_MAX}`,
      'p2p.instrument_schema_invalid',
    );
  }
  return { guidance, forbidden: [...new Set(forbidden)] };
}

function parseCashRules(input: MethodCashRules): MethodCashRules {
  const meetingGuidance = typeof input?.meetingGuidance === 'string' ? input.meetingGuidance.trim() : '';
  const proof = typeof input?.proof === 'string' ? input.proof.trim() : '';
  const release = input?.releaseWindowSeconds;
  if (
    meetingGuidance.length === 0 ||
    meetingGuidance.length > CASH_TEXT_MAX ||
    proof.length === 0 ||
    proof.length > CASH_TEXT_MAX ||
    !Number.isInteger(release) ||
    release < CASH_RELEASE_MIN_SECONDS ||
    release > CASH_RELEASE_MAX_SECONDS
  ) {
    throw new InstrumentError(
      `Cash-in-person rules need meeting and proof guidance of 1 to ${CASH_TEXT_MAX} characters and a release window of ${CASH_RELEASE_MIN_SECONDS} to ${CASH_RELEASE_MAX_SECONDS} seconds`,
      'p2p.instrument_schema_invalid',
    );
  }
  return { meetingGuidance, proof, releaseWindowSeconds: release };
}

function emptyRegistry(): InstrumentError {
  return new InstrumentError(resolveP2pCopy(P2P_COPY.methodUnknown), 'p2p.instrument_method_unknown');
}

function notFound(id: string): InstrumentError {
  return new InstrumentError(`No payment instrument is available for ${id}`, 'p2p.instrument_not_found');
}

function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}

export { InstrumentError };
export type { InstrumentDetails, MethodSchema, FieldSpec };

export function maskedValue(value: string): string {
  const compact = value.replace(/\s+/g, '');
  return compact.length > 6 ? `•••• ${compact.slice(-4)}` : '••••';
}
