import type { Queryable } from '@intafaced/db';

const FOUNDER_CONTROL_LOCK = 'identity.founder-controls';

export async function lockFounderControls(tx: Queryable): Promise<void> {
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${FOUNDER_CONTROL_LOCK}, 0))`;
}
