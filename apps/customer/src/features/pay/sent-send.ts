import type { ApiClient, ApiResult } from '../../shared/api';
import { BANK_TRANSFERS_SENT } from '@intafaced/contracts/bank-transfers-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';

export const SENT_NOT_FOUND = 'bank.personal_transfer_not_found';

export type SentSend = ProcedureOutput<typeof BANK_TRANSFERS_SENT>;

export const fetchSentSend = (api: ApiClient, transferId: string, signal?: AbortSignal): Promise<ApiResult<SentSend>> =>
  api.call(BANK_TRANSFERS_SENT, { transferId }, { signal });
