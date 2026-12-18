import type { ApiClient, ApiResult } from '../../shared/api';
import { BANK_TRANSFERS_HELD } from '@intafaced/contracts/bank-transfers-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';

export const SEND_IN_REVIEW = 'bank.personal_send_in_review';

export type HeldSend = ProcedureOutput<typeof BANK_TRANSFERS_HELD>;

export const fetchHeldSend = (api: ApiClient, transferId: string, signal?: AbortSignal): Promise<ApiResult<HeldSend>> =>
  api.call(BANK_TRANSFERS_HELD, { transferId }, { signal });

export const heldSendHref = (transferId: string): string => `/pay/history/${encodeURIComponent(transferId)}`;
