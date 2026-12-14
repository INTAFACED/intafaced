import type { PortalTools } from '../../api-tools';
import { sizedOut } from './application-refusals';
import './requests-refusals';
import { PAY_KYB_REQUESTS_LIST, PAY_KYB_REQUESTS_ANSWER } from '@intafaced/contracts/pay-kyb-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';

export type RequestsView = ProcedureOutput<typeof PAY_KYB_REQUESTS_LIST>;
export type InformationRequest = RequestsView['requests'][number];

export const requestsApi = ({ queryRecord, mutateRecord }: PortalTools) => ({
  kybRequests: (merchantId: string, signal?: AbortSignal) => queryRecord(PAY_KYB_REQUESTS_LIST, { merchantId }, signal),
  kybRequestAnswer: (requestId: string, note: string | null, file: { contentType: string; bytesBase64: string } | null) =>
    mutateRecord(PAY_KYB_REQUESTS_ANSWER, { requestId, ...(note ? { note } : {}), ...(file ? { file } : {}) }).then(sizedOut),
});
