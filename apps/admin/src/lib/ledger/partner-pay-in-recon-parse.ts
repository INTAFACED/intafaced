import {
  BANK_OPS_PARTNER_PAY_IN_RECON,
  type PartnerPayInLineStatus,
  type PartnerPayInRecon,
  type PartnerPayInReconSide,
  type PartnerPayInReconVerdict,
} from '@intafaced/contracts/bank-ops-procedures';

export type { PartnerPayInLineStatus, PartnerPayInRecon, PartnerPayInReconSide, PartnerPayInReconVerdict };

export const PARTNER_VERDICT_WORDS: Readonly<Record<PartnerPayInReconVerdict, string>> = {
  matched: 'Green: every pay-in on our record matches the partner\u2019s own book.',
  break: 'Break: our records and the partner do not agree.',
  nothing_to_compare: 'Nothing to compare: no partner pay-ins in this period.',
};

export const PARTNER_LINE_WORDS: Readonly<Record<PartnerPayInLineStatus, string>> = {
  matched: 'Matched',
  not_reported_by_partner: 'Break: on our record, not reported by the partner',
  not_in_app: 'Break: on the partner\u2019s book, not on our record',
  amounts_differ: 'Break: amounts or asset differ',
};

/**
 * Strictly parses svc-bank's `ops.partnerPayInRecon` reply against the contract record; a verdict that disagrees with
 * `matched` or any malformed field rejects the whole reply, never guessing zero.
 */
export function parsePartnerPayInRecon(raw: unknown): PartnerPayInRecon | null {
  const parsed = BANK_OPS_PARTNER_PAY_IN_RECON.output.safeParse(raw);
  if (!parsed.success) return null;
  const data = parsed.data;
  if (data.partner.state === 'read' && data.partner.matched !== (data.partner.verdict === 'matched')) return null;
  return data;
}
