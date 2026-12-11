import type {
  AddressReputation,
  ProtocolAddressLabel,
  ProtocolComplianceRefusal,
  ProtocolComplianceReport,
  ProtocolComplianceReview,
} from '@intafaced/contracts/protocol-address-risk';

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

export const LABEL_REPUTATION: Readonly<Record<LabelKind, AddressReputation>> = {
  phishing: 'UNSAFE',
  sanctioned: 'UNSAFE',
  risk: 'CAUTION',
  name: 'UNKNOWN',
  exchange: 'UNKNOWN',
  contract_type: 'UNKNOWN',
};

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
  queue(chainId: number, limit: number): Promise<ProtocolComplianceReport[]>;
  ask(input: { chainId: number; reportId: string; kind: LabelKind; reason: string; requesterId: string }): Promise<AskOutcome>;
  approve(input: { chainId: number; reviewId: string; approverId: string }): Promise<ApproveOutcome>;
}

const QUEUE_LIMIT = 200;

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
