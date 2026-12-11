import type { Sql } from 'postgres';
import { createCategoryGuards } from '../../onboarding-policy/category.js';
import type { PartialPayGuards } from '../guards.js';

export function createRcMerchant08CategoryGuards(deps: { sql: Sql }): PartialPayGuards {
  return createCategoryGuards(deps);
}
