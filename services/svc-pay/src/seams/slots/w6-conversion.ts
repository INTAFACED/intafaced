import type { Sql } from 'postgres';
import type { PartialPayGuards } from '../guards.js';

export function createW6ConversionGuards(_deps: { sql: Sql }): PartialPayGuards {
  return {};
}
