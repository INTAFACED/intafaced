import {
  IDENTITY_KYC_HISTORY_FOR,
  IDENTITY_KYC_SELFIE_LIST_FOR,
  IDENTITY_KYC_PENDING,
  IDENTITY_KYC_REJECT,
  IDENTITY_KYC_PROOF_OF_ADDRESS_LIST_FOR,
  IDENTITY_KYC_CAPABILITIES_GET_FOR,
  IDENTITY_KYC_CAPABILITIES_SET,
  IDENTITY_KYC_APPROVE,
} from '@intafaced/contracts/identity-kyc-procedures';
import {
  IDENTITY_COMPLIANCE_FREEZE_IDENTITY,
  IDENTITY_COMPLIANCE_UNFREEZE_IDENTITY,
} from '@intafaced/contracts/identity-compliance-procedures';
import {
  BANK_OPS_ACCRUE_INTEREST,
  BANK_OPS_ABANDON_PENDING_LOAN,
  BANK_OPS_RECONCILE_LOAN_RESERVE,
} from '@intafaced/contracts/bank-ops-3-procedures';
import {
  BANK_OPS_RUN_RISK_SWEEP,
  BANK_OPS_RUN_DUE_TRANSFERS,
  BANK_OPS_RESUME_PENDING_LOANS,
} from '@intafaced/contracts/bank-ops-procedures';

export type ToolAuthority = 'module' | 'treasury';

export function usesAccountConsole(toolId: string): boolean {
  return ['identity.compliance.freezeIdentity', 'identity.compliance.unfreezeIdentity'].includes(toolId);
}

type ToolKind = 'query' | 'mutation';

type EdgeModule = 'identity' | 'bank';

export type ToolGroup = 'identity' | 'bank';

type FieldType = 'string' | 'uuid' | 'number' | 'boolean' | 'json' | 'enum';

interface ToolField {
  readonly name: string;
  readonly type: FieldType;
  readonly label: string;
  readonly required?: boolean;
  readonly placeholder?: string;
  readonly enumValues?: readonly string[];
  readonly hint?: string;
}

export interface OperatorTool {
  readonly id: string;
  readonly group: ToolGroup;
  readonly label: string;
  readonly summary: string;
  readonly edgeModule: EdgeModule;
  readonly procedure: string;
  readonly kind: ToolKind;
  readonly authority: ToolAuthority;
  readonly scope: string;
  readonly consequential: boolean;
  readonly fields: readonly ToolField[];
}

const toolOf = <R extends { readonly module: EdgeModule; readonly path: string; readonly kind: ToolKind }>(record: R) => ({
  edgeModule: record.module,
  procedure: record.path,
  kind: record.kind,
});

export const OPERATOR_TOOLS: readonly OperatorTool[] = [
  {
    id: 'identity.kyc.pending',
    group: 'identity',
    label: 'KYC pending queue',
    summary: 'List KYC records waiting for an operator decision.',
    ...toolOf(IDENTITY_KYC_PENDING),
    authority: 'module',
    scope: 'admin:compliance',
    consequential: false,
    fields: [{ name: 'limit', type: 'number', label: 'Limit', placeholder: '50', hint: '1–200, optional' }],
  },
  {
    id: 'identity.kyc.approve',
    group: 'identity',
    label: 'KYC approve',
    summary: 'Approve a pending KYC record — grants custodial access at that tier. Requires MFA on the token.',
    ...toolOf(IDENTITY_KYC_APPROVE),
    authority: 'module',
    scope: 'admin:compliance',
    consequential: true,
    fields: [
      { name: 'recordId', type: 'uuid', label: 'Record id', required: true },
      {
        name: 'expiresAt',
        type: 'string',
        label: 'Expires at (ISO, optional)',
        placeholder: '2027-01-01T00:00:00.000Z',
        hint: 'Omit or empty for no expiry',
      },
    ],
  },
  {
    id: 'identity.kyc.reject',
    group: 'identity',
    label: 'KYC reject',
    summary:
      'Reject a pending KYC record with a reason from the owner list; the customer sees the reason and what to do. Grants nothing. Requires MFA on the token.',
    ...toolOf(IDENTITY_KYC_REJECT),
    authority: 'module',
    scope: 'admin:compliance',
    consequential: true,
    fields: [
      { name: 'recordId', type: 'uuid', label: 'Record id', required: true },
      {
        name: 'reasonCode',
        type: 'string',
        label: 'Reason code',
        required: true,
        placeholder: 'document_unreadable',
        hint: "A code from the owner's reject reasons (IDENTITY_KYC_REJECT_REASONS); unset refuses",
      },
      { name: 'customerNote', type: 'string', label: 'Note to the customer (optional)', hint: 'Up to 500 characters' },
      { name: 'noteVisible', type: 'boolean', label: 'Show the note to the customer', hint: 'Off keeps the note for staff only' },
    ],
  },
  {
    id: 'identity.kyc.historyFor',
    group: 'identity',
    label: 'KYC case history',
    summary: "One person's verification cases, newest first: state, each step, the reject reason and the note shown to them.",
    ...toolOf(IDENTITY_KYC_HISTORY_FOR),
    authority: 'module',
    scope: 'admin:compliance',
    consequential: false,
    fields: [
      { name: 'userId', type: 'uuid', label: 'User id', required: true },
      { name: 'limit', type: 'number', label: 'Limit', placeholder: '20', hint: '1–200', required: true },
    ],
  },
  {
    id: 'identity.kyc.proofOfAddress.listFor',
    group: 'identity',
    label: 'Proof of address',
    summary:
      "One person's proof-of-address submissions, newest first: document type, country, date issued, status, and a flag when the country differs from the approved residence.",
    ...toolOf(IDENTITY_KYC_PROOF_OF_ADDRESS_LIST_FOR),
    authority: 'module',
    scope: 'admin:compliance',
    consequential: false,
    fields: [
      { name: 'userId', type: 'uuid', label: 'User id', required: true },
      { name: 'limit', type: 'number', label: 'Limit', placeholder: '20', hint: '1–50', required: true },
    ],
  },
  {
    id: 'identity.kyc.selfie.listFor',
    group: 'identity',
    label: 'Selfies',
    summary:
      "One person's selfies, newest first, for the manual comparison with the ID photo (the automatic face match is not connected): status, and whether it came from a phone hand-off.",
    ...toolOf(IDENTITY_KYC_SELFIE_LIST_FOR),
    authority: 'module',
    scope: 'admin:compliance',
    consequential: false,
    fields: [
      { name: 'userId', type: 'uuid', label: 'User id', required: true },
      { name: 'limit', type: 'number', label: 'Limit', placeholder: '20', hint: '1–50', required: true },
    ],
  },
  {
    id: 'identity.kyc.capabilities.getFor',
    group: 'identity',
    label: 'KYC capabilities',
    summary:
      "One person's custody, transfer and trade capabilities: unrequested, pending, active or switched off, with the level that grants each.",
    ...toolOf(IDENTITY_KYC_CAPABILITIES_GET_FOR),
    authority: 'module',
    scope: 'admin:compliance',
    consequential: false,
    fields: [{ name: 'userId', type: 'uuid', label: 'User id', required: true }],
  },
  {
    id: 'identity.kyc.capabilities.set',
    group: 'identity',
    label: 'KYC capability off',
    summary:
      'Switch one capability off for good (inactive, terminal) with a code from the owner reason list. Needs a four-eyes approval bound to the person, the capability and the code. Requires MFA on the token.',
    ...toolOf(IDENTITY_KYC_CAPABILITIES_SET),
    authority: 'module',
    scope: 'admin:compliance',
    consequential: true,
    fields: [
      { name: 'userId', type: 'uuid', label: 'User id', required: true },
      {
        name: 'capability',
        type: 'string',
        label: 'Capability',
        required: true,
        placeholder: 'trade_crypto',
        hint: 'custody_crypto, custody_fiat, transfer_crypto, transfer_fiat or trade_crypto',
      },
      { name: 'state', type: 'string', label: 'State', required: true, placeholder: 'inactive', hint: 'Only inactive' },
      { name: 'reasonCode', type: 'string', label: 'Reason code', required: true, placeholder: 'document_unreadable' },
    ],
  },
  {
    id: 'identity.compliance.freezeIdentity',
    group: 'identity',
    label: 'Freeze identity',
    summary: 'Freeze a user: status frozen, sessions revoked, sub-accounts revoked.',
    ...toolOf(IDENTITY_COMPLIANCE_FREEZE_IDENTITY),
    authority: 'module',
    scope: 'admin:compliance',
    consequential: true,
    fields: [{ name: 'userId', type: 'uuid', label: 'User id', required: true }],
  },
  {
    id: 'identity.compliance.unfreezeIdentity',
    group: 'identity',
    label: 'Unfreeze identity',
    summary: 'Restore a frozen user to active. Does not re-open revoked sub-accounts.',
    ...toolOf(IDENTITY_COMPLIANCE_UNFREEZE_IDENTITY),
    authority: 'module',
    scope: 'admin:compliance',
    consequential: true,
    fields: [{ name: 'userId', type: 'uuid', label: 'User id', required: true }],
  },

  {
    id: 'bank.ops.runDueTransfers',
    group: 'bank',
    label: 'Run due standing transfers',
    summary: 'Sweep schedules that are due. Safe to re-run; stranded claims are counted.',
    ...toolOf(BANK_OPS_RUN_DUE_TRANSFERS),
    authority: 'treasury',
    scope: 'admin:treasury',
    consequential: true,
    fields: [{ name: 'limit', type: 'number', label: 'Limit', placeholder: '1000' }],
  },
  {
    id: 'bank.ops.accrueInterest',
    group: 'bank',
    label: 'Accrue earn interest',
    summary: 'Pay daily interest for one pool or every pool. Idempotent per pool/date.',
    ...toolOf(BANK_OPS_ACCRUE_INTEREST),
    authority: 'treasury',
    scope: 'admin:treasury',
    consequential: true,
    fields: [
      { name: 'poolId', type: 'uuid', label: 'Pool id (optional — omit for all)' },
      { name: 'at', type: 'string', label: 'At (ISO, optional)', placeholder: '2026-08-08T00:00:00.000Z' },
    ],
  },
  {
    id: 'bank.ops.runRiskSweep',
    group: 'bank',
    label: 'Loan risk sweep',
    summary: 'Mark loans, call margin, liquidate where the ladder requires. Operator-only.',
    ...toolOf(BANK_OPS_RUN_RISK_SWEEP),
    authority: 'treasury',
    scope: 'admin:treasury',
    consequential: true,
    fields: [{ name: 'limit', type: 'number', label: 'Limit', placeholder: '1000' }],
  },
  {
    id: 'bank.ops.resumePendingLoans',
    group: 'bank',
    label: 'Resume pending loans',
    summary: 'Re-drive loans stuck between collateral lock and draw.',
    ...toolOf(BANK_OPS_RESUME_PENDING_LOANS),
    authority: 'treasury',
    scope: 'admin:treasury',
    consequential: true,
    fields: [{ name: 'limit', type: 'number', label: 'Limit', placeholder: '100' }],
  },
  {
    id: 'bank.ops.abandonPendingLoan',
    group: 'bank',
    label: 'Abandon pending loan',
    summary: 'Give up on a pending loan and release collateral back to the borrower.',
    ...toolOf(BANK_OPS_ABANDON_PENDING_LOAN),
    authority: 'treasury',
    scope: 'admin:treasury',
    consequential: true,
    fields: [{ name: 'loanId', type: 'uuid', label: 'Loan id', required: true }],
  },
  {
    id: 'bank.ops.reconcileLoanReserve',
    group: 'bank',
    label: 'Reconcile loan reserve',
    summary: 'Read reserve vs outstanding principal for a debt asset — not ledger.reconcile.',
    ...toolOf(BANK_OPS_RECONCILE_LOAN_RESERVE),
    authority: 'treasury',
    scope: 'admin:treasury',
    consequential: false,
    fields: [{ name: 'debtAssetId', type: 'string', label: 'Debt asset id', required: true, placeholder: 'USDT' }],
  },
] as const;

export function toolById(id: string): OperatorTool | undefined {
  return OPERATOR_TOOLS.find((t) => t.id === id);
}

export const TOOL_GROUPS: readonly { id: ToolGroup; label: string }[] = [
  { id: 'identity', label: 'Identity & compliance' },
  { id: 'bank', label: 'Bank ops' },
];
