import type { Queryable } from '@intafaced/db';

export const INSTRUMENT_OWNER_LOCK_CLASS = 8_140_703;

export async function lockInstrumentOwners(tx: Queryable, ...ownerIds: string[]): Promise<void> {
  for (const ownerId of [...new Set(ownerIds)].sort()) {
    await tx`SELECT pg_advisory_xact_lock(${INSTRUMENT_OWNER_LOCK_CLASS}, hashtext(${ownerId}))`;
  }
}
