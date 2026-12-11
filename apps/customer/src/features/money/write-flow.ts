import { createApiClient, parsesAs, type ApiClient, type ApiResult } from '../../shared/api';
import { bankWriteForReview } from './contracts';
import { settleRefusal } from './money-refusal-copy';
import type { ActionSpec } from './components';

export const writeName = (spec: ActionSpec): string => spec.record.path;

export function sendWrite(
  api: Pick<ApiClient, 'call'>,
  spec: ActionSpec,
  sent: Record<string, unknown>,
  input: Record<string, unknown>,
): Promise<ApiResult<unknown>> {
  const verified = (data: unknown) => spec.verifyOutcome?.(data, input) ?? true;
  return api.call(spec.record, sent, { accept: parsesAs(bankWriteForReview(spec.record.path, input).refine(verified)) });
}

export const wire = (data: unknown) => new Response(JSON.stringify({ result: { data } }));
export const refusal = (status: number, code: string, message = 'operator text') =>
  new Response(JSON.stringify({ error: { message, code: -32603, data: { code: 'BAD_REQUEST', httpStatus: status, cause: { code } } } }), {
    status,
  });

export async function sendReviewed(
  spec: ActionSpec,
  values: Record<string, string>,
  requestId: string,
  fetcher: typeof fetch,
): Promise<{ input: Record<string, unknown>; outcome: ApiResult<unknown>; refusedFirst: boolean }> {
  const api = createApiClient({ fetch: fetcher });
  const input = spec.input(values, requestId);
  const sent = await sendWrite(api, spec, input, input);
  const settled = settleRefusal(sent, writeName(spec));
  return { input, outcome: settled.outcome, refusedFirst: settled.refusedFirst };
}
