/**
 * Versioned risk agreements and margin terms of use (D-account-07): the data the operator publishes and the
 * compliance view lists.
 *
 *   - the text is the owner's, per jurisdiction. Nothing here carries agreement wording, and a jurisdiction with no
 *     published text is refused (`trade.agreement_region_unavailable`), not shown a default;
 *   - a version is published once and never edited; a change is a new version, and old acceptances stay linked to
 *     the version (and the exact jurisdiction text id) the user saw;
 *   - acceptance is idempotent on (user, kind, version): a repeat keeps the first row and its time.
 *
 * No customer door asks for an acceptance and no futures open waits on one (owner decision 2026-10-27, until launch
 * prep). No money moves here and no ledger recipe is imported.
 */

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

/** The stable id of one jurisdiction text of one version. Stored on every acceptance. */
export function agreementTextId(kind: AgreementKind, version: number, region: string): string {
  return `${kind}:v${version}:${region}`;
}

/** Edge regions are compared upper-case. A blank or missing region matches nothing. */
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
  /** The highest published version of the kind, with every jurisdiction text. Null: nothing published. */
  current(kind: AgreementKind): Promise<AgreementVersion | null>;
  getAcceptance(userId: string, kind: AgreementKind, version: number): Promise<AgreementAcceptance | null>;
  /** Insert, or return the row that is already there. `created` is false on a repeat. */
  recordAcceptance(row: AgreementAcceptance): Promise<{ acceptance: AgreementAcceptance; created: boolean }>;
}

export class AgreementError extends Error {
  readonly status: number;

  constructor(
    readonly code: AgreementRefusalCode,
    message: string,
    /** Extra wire fields: the document id, the version, the region. Never agreement text. */
    readonly detail: Readonly<Record<string, unknown>> = {},
    status?: number,
  ) {
    super(message);
    this.name = 'AgreementError';
    this.status = status ?? (code === AGREEMENT_VERSION_STALE ? 409 : code === AGREEMENT_KIND_UNKNOWN ? 400 : 403);
  }
}

/** The text a region is shown, or the typed refusal that says why there is none. */
export function resolveAgreementText(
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
  /** False when this (user, kind, version) was already accepted: the first row stands. */
  readonly created: boolean;
}
