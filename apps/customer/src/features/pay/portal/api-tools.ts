import type { z, ZodType } from 'zod';
import type { ProcedureInput, ProcedureOutput } from '@intafaced/contracts/procedure';
import { callAs, type ApiClient, type ApiResult, type AppProcedure } from '../../../shared/api';
import { portalRefusal, refusalText } from './refusal';
import * as p from './schemas';
import { confirmDestination, confirmReceivingWallet, type DestinationProof } from './access/destination-step-up';

export const PAGE_SIZE = 25;

type PayRecord = AppProcedure & { readonly module: 'pay' };

type ListInput<R extends PayRecord> = Omit<ProcedureInput<R>, 'limit'> &
  Partial<Pick<ProcedureInput<R>, Extract<'limit', keyof ProcedureInput<R>>>>;

export function portalTools(api: ApiClient, userId: string | null) {
  const signedIn = () => (userId ? null : portalRefusal('signInRequired', 'unauthorized'));
  async function queryRecord<R extends PayRecord>(
    record: R,
    input: ProcedureInput<R>,
    signal?: AbortSignal,
  ): Promise<ApiResult<ProcedureOutput<R>>> {
    return signedIn() ?? api.call(record, input, { signal });
  }
  async function queryRecordAs<R extends PayRecord, T>(
    record: R,
    input: ProcedureInput<R>,
    schema: ZodType<T>,
    signal?: AbortSignal,
  ): Promise<ApiResult<T>> {
    return signedIn() ?? callAs(api, record, input, schema, { signal });
  }
  async function mutateRecord<R extends PayRecord>(
    record: R,
    input: ProcedureInput<R>,
    opts?: { keepalive?: boolean },
  ): Promise<ApiResult<ProcedureOutput<R>>> {
    const denied = signedIn();
    if (denied) return denied;
    const result = await api.call(record, input, opts?.keepalive ? { keepalive: true } : {});
    return result.ok ? result : { ...result, message: refusalText(result) };
  }
  const listRecord = <R extends PayRecord>(record: R, input: ListInput<R>, signal?: AbortSignal) =>
    queryRecord(record, { limit: PAGE_SIZE, ...input } as ProcedureInput<R>, signal);
  const listRecordAs = <R extends PayRecord, T extends z.ZodTypeAny>(record: R, input: ListInput<R>, item: T, signal?: AbortSignal) =>
    queryRecordAs(record, { limit: PAGE_SIZE, ...input } as ProcedureInput<R>, p.page(item), signal);
  const confirmDestinationStepUp = (
    destination: { merchantId: string; railId: string; kind: string; ref: string },
    proof: DestinationProof,
  ) => signedIn() ?? confirmDestination(api, destination, proof);
  const confirmReceivingWalletStepUp = (
    wallet: { merchantId: string; family: 'evm'; extendedPublicKey: string },
    proof: DestinationProof,
  ) => signedIn() ?? confirmReceivingWallet(api, wallet, proof);
  return {
    userId,
    queryRecord,
    queryRecordAs,
    mutateRecord,
    listRecord,
    listRecordAs,
    confirmDestinationStepUp,
    confirmReceivingWalletStepUp,
  };
}
export type PortalTools = ReturnType<typeof portalTools>;
