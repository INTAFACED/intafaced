import {
  BANK_GLOBAL_CANCEL,
  BANK_GLOBAL_CORRIDORS_LIST,
  BANK_GLOBAL_HOLD_GET,
  BANK_GLOBAL_HOLD_UPLOAD_PROOF,
  BANK_GLOBAL_LIST,
  BANK_GLOBAL_PARTNER,
  BANK_GLOBAL_QUOTE,
  BANK_GLOBAL_RECALL,
  BANK_GLOBAL_RECEIPT,
  BANK_GLOBAL_RECIPIENTS_ADD,
  BANK_GLOBAL_RECIPIENTS_LIST,
  BANK_GLOBAL_RECIPIENTS_REMOVE,
  BANK_GLOBAL_RECIPIENTS_VALIDATE,
  BANK_GLOBAL_SEND,
} from '@intafaced/contracts/bank-global-procedures';
import type { ApiClient } from './deps';
import { sendInput, sendStepUpRequest, type SendDraft } from './global-model';

export function createGlobalApi(api: ApiClient) {
  return {
    partner: (signal?: AbortSignal) => api.call(BANK_GLOBAL_PARTNER, undefined, { signal }),
    corridors: (signal?: AbortSignal) => api.call(BANK_GLOBAL_CORRIDORS_LIST, undefined, { signal }),
    recipients: (signal?: AbortSignal) => api.call(BANK_GLOBAL_RECIPIENTS_LIST, { limit: 100 }, { signal }),
    validate: (input: { account: string; bic?: string }, signal?: AbortSignal) =>
      api.call(BANK_GLOBAL_RECIPIENTS_VALIDATE, input, { signal }),
    addRecipient: (
      input: { idempotencyKey: string; name: string; account: string; country: string; bic?: string; label?: string },
      signal?: AbortSignal,
    ) => api.call(BANK_GLOBAL_RECIPIENTS_ADD, input, { signal }),
    removeRecipient: (input: { recipientId: string; idempotencyKey: string }, signal?: AbortSignal) =>
      api.call(BANK_GLOBAL_RECIPIENTS_REMOVE, input, { signal }),
    quote: (input: { asset: string; amount: string; toCurrency: string }, signal?: AbortSignal) =>
      api.call(BANK_GLOBAL_QUOTE, input, { signal }),
    sends: (signal?: AbortSignal) => api.call(BANK_GLOBAL_LIST, { limit: 20 }, { signal }),
    send: (draft: SendDraft, stepUpApprovalId: string, signal?: AbortSignal) =>
      api.call(BANK_GLOBAL_SEND, sendInput(draft, stepUpApprovalId), { signal }),
    hold: (id: string, signal?: AbortSignal) => api.call(BANK_GLOBAL_HOLD_GET, { id }, { signal }),
    uploadProof: (input: { id: string; name: string; type: string; contentBase64: string }, signal?: AbortSignal) =>
      api.call(BANK_GLOBAL_HOLD_UPLOAD_PROOF, input, { signal }),
    cancel: (id: string, signal?: AbortSignal) => api.call(BANK_GLOBAL_CANCEL, { id }, { signal }),
    recall: (input: { id: string; reason: string }, signal?: AbortSignal) => api.call(BANK_GLOBAL_RECALL, input, { signal }),
    receipt: (id: string, signal?: AbortSignal) => api.call(BANK_GLOBAL_RECEIPT, { id }, { signal }),
    stepUpRequest: sendStepUpRequest,
  };
}
