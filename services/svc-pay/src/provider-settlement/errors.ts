export type ProviderSettlementErrorCode =
  | 'pay.provider_contract_unset'
  | 'pay.provider_fee_schedule_unset'
  | 'pay.provider_reserve_terms_unset'
  | 'pay.provider_rounding_unset'
  | 'pay.provider_contract_invalid'
  | 'pay.provider_contract_mismatch'
  | 'pay.settlement_file_invalid'
  | 'pay.settlement_file_empty';

export class ProviderSettlementError extends Error {
  constructor(
    readonly code: ProviderSettlementErrorCode,
    message: string = code,
  ) {
    super(message);
    this.name = 'ProviderSettlementError';
  }
}
