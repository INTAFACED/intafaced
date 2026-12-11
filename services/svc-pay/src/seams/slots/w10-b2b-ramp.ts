import type { Sql } from 'postgres';
import type { PartialPayGuards } from '../guards.js';
import { loadB2bRampConfig, type B2bRampEnv } from '../../b2b-ramp/config.js';

export function createW10B2bRampGuards(deps: { sql: Sql; env?: B2bRampEnv }): PartialPayGuards {
  void deps.sql;
  loadB2bRampConfig(deps.env ?? process.env);
  return {};
}
