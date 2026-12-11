import { z } from 'zod';
import type { ApiClient, ApiResult } from '../../shared/api';
import { DATA_PRODUCTS, type Environment, type Protocol } from './developers-model';
import type { Read } from './use-read';
import {
  hostsSchema,
  termsSchema,
  regionalRuleSchema,
  botPolicySchema,
  type Term,
} from '@intafaced/contracts/customer-developers-developers-values';

export const DEVELOPER_HOSTS_UNSET = 'trade.developer_hosts_unset';
export const DEVELOPER_DATA_TERMS_UNSET = 'trade.developer_data_terms_unset';
export const DEVELOPER_REGIONAL_RULE_UNSET = 'trade.developer_regional_rule_unset';
const DEVELOPER_BOT_POLICY_UNSET = 'trade.developer_bot_policy_unset';

export type DataProduct = (typeof DATA_PRODUCTS)[number];
export type ProductTerms = Record<Term, string> | null;

export const readDeveloperHosts = (api: ApiClient, signal: AbortSignal): Promise<ApiResult<z.infer<typeof hostsSchema>>> =>
  api.plain('trade', '/developer-portal/hosts', hostsSchema, { signal });

export const readDataTerms = (api: ApiClient, signal: AbortSignal): Promise<ApiResult<z.infer<typeof termsSchema>>> =>
  api.plain('trade', '/developer-portal/data-terms', termsSchema, { signal });

export function hostsView(
  read: Read<z.infer<typeof hostsSchema>>,
):
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'table'; read: (protocol: Protocol, environment: Environment) => string | null; unsetCode: string | null } {
  if (read.status === 'loading') return { kind: 'loading' };
  if (read.status === 'failed') {
    return read.code === DEVELOPER_HOSTS_UNSET ? { kind: 'table', read: () => null, unsetCode: read.code } : { kind: 'failed' };
  }
  const { hosts } = read.data;
  return {
    kind: 'table',
    read: (protocol, environment) => hosts.find((row) => row.protocol === protocol && row.environment === environment)?.host ?? null,
    unsetCode: null,
  };
}

export function termsView(
  read: Read<z.infer<typeof termsSchema>>,
): { kind: 'loading' } | { kind: 'failed' } | { kind: 'table'; termsOf: (product: DataProduct) => ProductTerms; unsetCode: string | null } {
  if (read.status === 'loading') return { kind: 'loading' };
  if (read.status === 'failed') {
    return read.code === DEVELOPER_DATA_TERMS_UNSET ? { kind: 'table', termsOf: () => null, unsetCode: read.code } : { kind: 'failed' };
  }
  const { products } = read.data;
  return { kind: 'table', termsOf: (product) => products.find((row) => row.product === product)?.terms ?? null, unsetCode: null };
}

export const readRegionalRule = (api: ApiClient, signal: AbortSignal): Promise<ApiResult<z.infer<typeof regionalRuleSchema>>> =>
  api.plain('trade', '/developer-portal/regional-rule', regionalRuleSchema, { signal });

export function regionalRuleView(
  read: Read<z.infer<typeof regionalRuleSchema>>,
): { kind: 'loading' } | { kind: 'failed' } | { kind: 'set'; rule: string } | { kind: 'unset'; code: string } {
  if (read.status === 'loading') return { kind: 'loading' };
  if (read.status === 'failed') {
    return read.code === DEVELOPER_REGIONAL_RULE_UNSET ? { kind: 'unset', code: read.code } : { kind: 'failed' };
  }
  return { kind: 'set', rule: read.data.rule };
}

export const readBotPolicy = (api: ApiClient, signal: AbortSignal): Promise<ApiResult<z.infer<typeof botPolicySchema>>> =>
  api.plain('trade', '/developer-portal/bot-policy', botPolicySchema, { signal });

export function botPolicyView(
  read: Read<z.infer<typeof botPolicySchema>>,
): { kind: 'loading' } | { kind: 'failed' } | { kind: 'set'; policy: string } | { kind: 'unset'; code: string } {
  if (read.status === 'loading') return { kind: 'loading' };
  if (read.status === 'failed') return read.code === DEVELOPER_BOT_POLICY_UNSET ? { kind: 'unset', code: read.code } : { kind: 'failed' };
  return { kind: 'set', policy: read.data.policy };
}
