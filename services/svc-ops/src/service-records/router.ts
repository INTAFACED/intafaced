import { TRPCError } from '@trpc/server';
import {
  SERVICE_NOT_FOUND,
  SERVICE_RECORD_INVALID,
  SERVICE_RECORD_STALE,
  SERVICE_STORAGE_UNCONFIGURED,
  serviceListOutputSchema,
  serviceRecordValues,
} from '@intafaced/contracts/ops-console-services';
import { router, scopedProcedure } from '@intafaced/contracts/trpc';
import { isModuleId, type ModuleId } from '@intafaced/config';
import { OpsError } from '../codes.js';
import type { ServiceRecordStore } from './store.js';
import { OPS_SERVICES_GET, OPS_SERVICES_SET } from '@intafaced/contracts/ops-services-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { opsRefusal } from '../refusal.js';

const guards = { module: 'core-ops' as const, plane: 'fiat' as const };

export interface ServiceRecordsDeps {
  readonly store: ServiceRecordStore | undefined;
  readonly now: () => string;
}

const refusal = (code: 'BAD_REQUEST' | 'NOT_FOUND' | 'CONFLICT' | 'PRECONDITION_FAILED', err: OpsError) =>
  new TRPCError({ code, message: `${err.code} — ${err.message}`, cause: err });

function storeOf(deps: ServiceRecordsDeps): ServiceRecordStore {
  if (!deps.store)
    throw refusal(
      'PRECONDITION_FAILED',
      new OpsError(SERVICE_STORAGE_UNCONFIGURED, 'no durable storage is configured for service records, so no owner can be read or set'),
    );
  return deps.store;
}

function moduleOf(value: string): ModuleId {
  if (!isModuleId(value)) throw refusal('NOT_FOUND', new OpsError(SERVICE_NOT_FOUND, `${value} is not a platform module`));
  return value;
}

export function createServiceRecordsRouter(deps: ServiceRecordsDeps) {
  return router({
    list: scopedProcedure('admin:read', guards)
      .output(serviceListOutputSchema)
      .query(async () => ({ records: await storeOf(deps).list(), asOf: deps.now() })),
    get: mountRecord(
      OPS_SERVICES_GET,
      async ({ input }) => {
        const module = moduleOf(input.module);
        return { record: await storeOf(deps).get(module), asOf: deps.now() };
      },
      opsRefusal,
    ),
    set: mountRecord(
      OPS_SERVICES_SET,
      async ({ ctx, input }) => {
        const module = moduleOf(input.module);
        const checked = serviceRecordValues(module, input);
        if (!checked.ok)
          throw refusal(
            'BAD_REQUEST',
            new OpsError(SERVICE_RECORD_INVALID, `not a value the service record takes: ${checked.invalid.join(', ')}`),
          );
        const store = storeOf(deps);
        const at = deps.now();
        try {
          return { record: await store.set(module, input.expectedRevision, checked.values, ctx.principal.userId, at), asOf: at };
        } catch (err) {
          if (err instanceof OpsError && err.code === SERVICE_RECORD_STALE) throw refusal('CONFLICT', err);
          throw err;
        }
      },
      opsRefusal,
    ),
  });
}
