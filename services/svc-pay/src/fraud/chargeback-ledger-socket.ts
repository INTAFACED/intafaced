export const CHARGEBACK_LEDGER_SOCKET_ID = 'socket.pay-chargeback-ledger-wire' as const;

export const CHARGEBACK_LEDGER_REFUSE_CODE = 'pay.chargeback_ledger_unwired' as const;

export const CHARGEBACK_LEDGER_UNCOVERED_CODE = 'pay.chargeback_uncovered' as const;

export const CHARGEBACK_LEDGER_PLAN_CONFLICT_CODE = 'pay.chargeback_plan_conflict' as const;

const CHARGEBACK_NOTHING_TO_REVERSE_CODE = 'pay.chargeback_nothing_to_reverse' as const;

export const CHARGEBACK_SHORTFALL_UNFUNDED_CODE = 'pay.chargeback_shortfall_unfunded' as const;

const CHARGEBACK_NOT_IN_OUR_CUSTODY_CODE = 'pay.payment_not_in_our_custody' as const;

export type ChargebackLedgerRefuseCode =
  | typeof CHARGEBACK_LEDGER_REFUSE_CODE
  | typeof CHARGEBACK_NOT_IN_OUR_CUSTODY_CODE
  | typeof CHARGEBACK_LEDGER_UNCOVERED_CODE
  | typeof CHARGEBACK_LEDGER_PLAN_CONFLICT_CODE
  | typeof CHARGEBACK_NOTHING_TO_REVERSE_CODE
  | typeof CHARGEBACK_SHORTFALL_UNFUNDED_CODE;

export interface ChargebackLedgerRefuse {
  readonly code: ChargebackLedgerRefuseCode;
  readonly socket: typeof CHARGEBACK_LEDGER_SOCKET_ID;
  readonly message: string;
  readonly disputeId: string;
  readonly paymentId: string;
}

export function refuseChargebackLedgerPost(input: { readonly disputeId: string; readonly paymentId: string }): ChargebackLedgerRefuse {
  return {
    code: CHARGEBACK_LEDGER_REFUSE_CODE,
    socket: CHARGEBACK_LEDGER_SOCKET_ID,
    message: 'Chargeback ledger port absent ' + `(${CHARGEBACK_LEDGER_SOCKET_ID}). Dispute case recorded; no value moved.`,
    disputeId: input.disputeId,
    paymentId: input.paymentId,
  };
}

export function refuseChargebackNotInOurCustody(input: { readonly disputeId: string; readonly paymentId: string }): ChargebackLedgerRefuse {
  return {
    code: CHARGEBACK_NOT_IN_OUR_CUSTODY_CODE,
    socket: CHARGEBACK_LEDGER_SOCKET_ID,
    message:
      'This payment was paid to the business’s own wallet or the partner, so the chargeback is taken from there ' +
      `(${CHARGEBACK_LEDGER_SOCKET_ID}). Dispute case recorded; no value moved.`,
    disputeId: input.disputeId,
    paymentId: input.paymentId,
  };
}

export function refuseChargebackUncovered(input: { readonly disputeId: string; readonly paymentId: string }): ChargebackLedgerRefuse {
  return {
    code: CHARGEBACK_LEDGER_UNCOVERED_CODE,
    socket: CHARGEBACK_LEDGER_SOCKET_ID,
    message:
      'Clearing and the merchant balance cannot cover this opening. The shortfall is a separate post ' +
      `(${CHARGEBACK_LEDGER_SOCKET_ID}). No value moved by this delivery.`,
    disputeId: input.disputeId,
    paymentId: input.paymentId,
  };
}

export function refuseChargebackNothingToReverse(input: {
  readonly disputeId: string;
  readonly paymentId: string;
}): ChargebackLedgerRefuse {
  return {
    code: CHARGEBACK_NOTHING_TO_REVERSE_CODE,
    socket: CHARGEBACK_LEDGER_SOCKET_ID,
    message:
      'No chargeback opening is booked for this dispute, so a won outcome does not credit the merchant ' +
      `(${CHARGEBACK_LEDGER_SOCKET_ID}).`,
    disputeId: input.disputeId,
    paymentId: input.paymentId,
  };
}

export function refuseChargebackShortfallUnfunded(input: {
  readonly disputeId: string;
  readonly paymentId: string;
}): ChargebackLedgerRefuse {
  return {
    code: CHARGEBACK_SHORTFALL_UNFUNDED_CODE,
    socket: CHARGEBACK_LEDGER_SOCKET_ID,
    message:
      'Insurance fund cannot cover the chargeback shortfall ' +
      `(${CHARGEBACK_SHORTFALL_UNFUNDED_CODE}). No opening and no shortfall were posted.`,
    disputeId: input.disputeId,
    paymentId: input.paymentId,
  };
}

export function refuseChargebackOpeningPostedShortfallUnfunded(input: {
  readonly disputeId: string;
  readonly paymentId: string;
}): ChargebackLedgerRefuse {
  return {
    code: CHARGEBACK_SHORTFALL_UNFUNDED_CODE,
    socket: CHARGEBACK_LEDGER_SOCKET_ID,
    message:
      'The chargeback opening was posted and the shortfall was not ' +
      `(${CHARGEBACK_SHORTFALL_UNFUNDED_CODE}). A later lost or closed delivery can book the shortfall.`,
    disputeId: input.disputeId,
    paymentId: input.paymentId,
  };
}

export function refuseChargebackPlanConflict(input: { readonly disputeId: string; readonly paymentId: string }): ChargebackLedgerRefuse {
  return {
    code: CHARGEBACK_LEDGER_PLAN_CONFLICT_CODE,
    socket: CHARGEBACK_LEDGER_SOCKET_ID,
    message:
      'This dispute already planned its opening for a different amount; the first plan stands ' +
      `(${CHARGEBACK_LEDGER_SOCKET_ID}). No value moved by this delivery.`,
    disputeId: input.disputeId,
    paymentId: input.paymentId,
  };
}
