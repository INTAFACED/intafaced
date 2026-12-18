import type { Sql } from 'postgres';

export const AGREEMENT_KINDS = ['derivatives_risk', 'margin_terms'] as const;
export type AgreementKind = (typeof AGREEMENT_KINDS)[number];

export function isAgreementKind(value: unknown): value is AgreementKind {
  return typeof value === 'string' && (AGREEMENT_KINDS as readonly string[]).includes(value);
}

const AGREEMENT_UNPUBLISHED = 'trade.agreement_unpublished' as const;
const AGREEMENT_REGION_UNAVAILABLE = 'trade.agreement_region_unavailable' as const;
const AGREEMENT_VERSION_STALE = 'trade.agreement_version_stale' as const;
const AGREEMENT_KIND_UNKNOWN = 'trade.agreement_kind_unknown' as const;

export type AgreementRefusalCode =
  typeof AGREEMENT_UNPUBLISHED | typeof AGREEMENT_REGION_UNAVAILABLE | typeof AGREEMENT_VERSION_STALE | typeof AGREEMENT_KIND_UNKNOWN;

export function agreementTextId(kind: AgreementKind, version: number, region: string): string {
  return `${kind}:v${version}:${region}`;
}

function normalizeRegion(region: string | null | undefined): string | null {
  const text = (region ?? '').trim().toUpperCase();
  return text === '' ? null : text;
}

export interface AgreementText {
  readonly region: string;
  readonly textId: string;
  readonly title: string;
  readonly body: string;
  readonly bodySha256: string;
}

export interface AgreementVersion {
  readonly kind: AgreementKind;
  readonly version: number;
  readonly publishedAt: Date;
  readonly texts: readonly AgreementText[];
}

export interface AgreementAcceptance {
  readonly userId: string;
  readonly kind: AgreementKind;
  readonly version: number;
  readonly region: string;
  readonly textId: string;
  readonly acceptedAt: Date;
}

export interface RiskAgreementStore {
  current(kind: AgreementKind): Promise<AgreementVersion | null>;
  getAcceptance(userId: string, kind: AgreementKind, version: number): Promise<AgreementAcceptance | null>;
  recordAcceptance(row: AgreementAcceptance): Promise<{ acceptance: AgreementAcceptance; created: boolean }>;
}

class AgreementError extends Error {
  readonly status: number;

  constructor(
    readonly code: AgreementRefusalCode,
    message: string,
    readonly detail: Readonly<Record<string, unknown>> = {},
    status?: number,
  ) {
    super(message);
    this.name = 'AgreementError';
    this.status = status ?? (code === AGREEMENT_VERSION_STALE ? 409 : code === AGREEMENT_KIND_UNKNOWN ? 400 : 403);
  }
}

function resolveAgreementText(
  version: AgreementVersion | null,
  kind: AgreementKind,
  region: string | null,
): { version: AgreementVersion; text: AgreementText } {
  if (!version) {
    throw new AgreementError(AGREEMENT_UNPUBLISHED, 'No agreement has been published for this product yet, so it cannot be opened.', {
      kind,
    });
  }
  const normalized = normalizeRegion(region);
  const text = normalized ? version.texts.find((t) => t.region === normalized) : undefined;
  if (!text) {
    throw new AgreementError(AGREEMENT_REGION_UNAVAILABLE, 'This product is not available in your region.', {
      kind,
      version: version.version,
      region: normalized,
    });
  }
  return { version, text };
}

export interface AcceptAgreementResult {
  readonly kind: AgreementKind;
  readonly version: number;
  readonly textId: string;
  readonly region: string;
  readonly acceptedAt: string;
  readonly created: boolean;
}

export async function acceptAgreement(
  store: RiskAgreementStore,
  input: { userId: string; kind: unknown; version: unknown; region: string | null; now: Date },
): Promise<AcceptAgreementResult> {
  if (!isAgreementKind(input.kind)) {
    throw new AgreementError(AGREEMENT_KIND_UNKNOWN, `kind must be one of ${AGREEMENT_KINDS.join(', ')}`);
  }
  const kind = input.kind;
  const { version, text } = resolveAgreementText(await store.current(kind), kind, input.region);
  if (typeof input.version !== 'number' || !Number.isInteger(input.version) || input.version !== version.version) {
    throw new AgreementError(AGREEMENT_VERSION_STALE, 'A newer version of this document is current. Read it before accepting.', {
      kind,
      currentVersion: version.version,
    });
  }
  const { acceptance, created } = await store.recordAcceptance({
    userId: input.userId,
    kind,
    version: version.version,
    region: text.region,
    textId: text.textId,
    acceptedAt: input.now,
  });
  return {
    kind,
    version: acceptance.version,
    textId: acceptance.textId,
    region: acceptance.region,
    acceptedAt: acceptance.acceptedAt.toISOString(),
    created,
  };
}

interface AcceptanceRow {
  user_id: string;
  kind: AgreementKind;
  version: number;
  region: string;
  text_id: string;
  accepted_at: Date;
}

function acceptanceOf(row: AcceptanceRow): AgreementAcceptance {
  return {
    userId: row.user_id,
    kind: row.kind,
    version: row.version,
    region: row.region,
    textId: row.text_id,
    acceptedAt: row.accepted_at,
  };
}

export function sqlRiskAgreementStore(sql: Sql): RiskAgreementStore {
  return {
    async current(kind) {
      const [head] = await sql<{ version: number; published_at: Date }[]>`
        SELECT version::int AS version, published_at
          FROM trade.risk_agreement_versions
         WHERE kind = ${kind}
         ORDER BY version DESC
         LIMIT 1`;
      if (!head) return null;
      const texts = await sql<{ region: string; text_id: string; title: string; body: string; body_sha256: string }[]>`
        SELECT region, text_id, title, body, body_sha256
          FROM trade.risk_agreement_texts
         WHERE kind = ${kind} AND version = ${head.version}
         ORDER BY region`;
      return {
        kind,
        version: head.version,
        publishedAt: head.published_at,
        texts: texts.map((t) => ({ region: t.region, textId: t.text_id, title: t.title, body: t.body, bodySha256: t.body_sha256 })),
      };
    },
    async getAcceptance(userId, kind, version) {
      const [row] = await sql<AcceptanceRow[]>`
        SELECT user_id::text, kind, version::int AS version, region, text_id, accepted_at
          FROM trade.risk_agreement_acceptances
         WHERE user_id = ${userId} AND kind = ${kind} AND version = ${version}`;
      return row ? acceptanceOf(row) : null;
    },
    async recordAcceptance(row) {
      const inserted = await sql<AcceptanceRow[]>`
        INSERT INTO trade.risk_agreement_acceptances (user_id, kind, version, region, text_id, accepted_at)
        VALUES (${row.userId}, ${row.kind}, ${row.version}, ${row.region}, ${row.textId}, ${row.acceptedAt})
        ON CONFLICT (user_id, kind, version) DO NOTHING
        RETURNING user_id::text, kind, version::int AS version, region, text_id, accepted_at`;
      if (inserted[0]) return { acceptance: acceptanceOf(inserted[0]), created: true };
      const [existing] = await sql<AcceptanceRow[]>`
        SELECT user_id::text, kind, version::int AS version, region, text_id, accepted_at
          FROM trade.risk_agreement_acceptances
         WHERE user_id = ${row.userId} AND kind = ${row.kind} AND version = ${row.version}`;
      return { acceptance: acceptanceOf(existing!), created: false };
    },
  };
}
