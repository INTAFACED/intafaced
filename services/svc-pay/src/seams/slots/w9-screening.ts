import type { Sql } from 'postgres';
import { createScreeningGuards, type ScreeningGuardDeps } from '../../screening/guard.js';
import type { PartialPayGuards } from '../guards.js';

export function createW9ScreeningGuards(deps: { sql: Sql } & Partial<Omit<ScreeningGuardDeps, 'sql'>>): PartialPayGuards {
  return createScreeningGuards(deps);
}
