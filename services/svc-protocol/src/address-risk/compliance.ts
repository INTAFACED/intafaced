import type {
  AddressReputation,
  ProtocolAddressLabel,
  ProtocolComplianceRefusal,
  ProtocolComplianceReport,
  ProtocolComplianceReview,
} from '@intafaced/contracts/protocol-address-risk';

/**
 * The compliance queue (D-developer-compliance-01, J-dex-protocol-30 #1 #2). An operator reads every report with who
 * filed it and how many duplicates by the same person were refused. A label is published by two different people: the
 * first asks, which leaves a pending review; a second person approves, and the label (a new version when one of that kind
 * exists), its history row, the review and the report's status change in one transaction. The person who asked can never
 * approve. A label is a record about an address, not a verdict, and nothing here holds or moves value.
 */
export class ComplianceRefusedError extends Error {
  constructor(
    readonly code: ProtocolComplianceRefusal,
    message: string,
  ) {
    super(message);
    this.name = 'ComplianceRefusedError';
  }
}

type LabelKind = ProtocolAddressLabel['kind'];

/** The reputation a published label of each kind carries. A name or a type says who or what, never how safe. */
export const LABEL_REPUTATION: Readonly<Record<LabelKind, AddressReputation>> = {
  phishing: 'UNSAFE',
  sanctioned: 'UNSAFE',
  risk: 'CAUTION',
  name: 'UNKNOWN',
  exchange: 'UNKNOWN',
  contract_type: 'UNKNOWN',
};

/** The label's shown value: the kind in words. */
export const LABEL_VALUE: Readonly<Record<LabelKind, string>> = {
  phishing: 'Phishing',
  sanctioned: 'Sanctioned',
  risk: 'Risk',
  name: 'Name',
  exchange: 'Exchange',
  contract_type: 'Contract type',
};

export type AskOutcome = { kind: 'asked'; review: ProtocolComplianceReview } | { kind: 'report_unknown' } | { kind: 'pending' };
export type ApproveOutcome =
  { kind: 'published'; review: ProtocolComplianceReview } | { kind: 'review_unknown' } | { kind: 'same_reviewer' };

export interface ComplianceStore {
  /** The chain's reports, newest first, each with its label reviews. */
  queue(chainId: number, limit: number): Promise<ProtocolComplianceReport[]>;
  /** A pending review, unless one for this report and kind is already pending (the business key). */
  ask(input: { chainId: number; reportId: string; kind: LabelKind; reason: string; requesterId: string }): Promise<AskOutcome>;
  /** In one transaction: the review, the label and its history row, and the report. A published review approves as itself. */
  approve(input: { chainId: number; reviewId: string; approverId: string }): Promise<ApproveOutcome>;
}

export const QUEUE_LIMIT = 200;

export async function readQueue(store: ComplianceStore, chainId: number, now: Date) {
  return { asOf: now.toISOString(), chainId, reports: await store.queue(chainId, QUEUE_LIMIT) };
}

export async function askLabel(
  store: ComplianceStore,
  input: { chainId: number; reportId: string; kind: LabelKind; reason: string; requesterId: string },
): Promise<ProtocolComplianceReview> {
  const outcome = await store.ask({ ...input, reason: input.reason.trim() });
  if (outcome.kind === 'report_unknown')
    throw new ComplianceRefusedError('protocol.compliance.report_unknown', 'That report is not in the queue on this network.');
  if (outcome.kind === 'pending')
    throw new ComplianceRefusedError(
      'protocol.compliance.review_pending',
      'A label of this kind is already waiting for a second reviewer on this report.',
    );
  return outcome.review;
}

export async function approveLabel(
  store: ComplianceStore,
  input: { chainId: number; reviewId: string; approverId: string },
): Promise<ProtocolComplianceReview> {
  const outcome = await store.approve(input);
  if (outcome.kind === 'review_unknown')
    throw new ComplianceRefusedError('protocol.compliance.review_unknown', 'That label review is not in the queue on this network.');
  if (outcome.kind === 'same_reviewer')
    throw new ComplianceRefusedError(
      'protocol.compliance.same_reviewer',
      'You asked for this label, so a different person must approve it. Nothing was published.',
    );
  return outcome.review;
}
