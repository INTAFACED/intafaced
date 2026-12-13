import type { Sql } from 'postgres';
import type { MerchantTermsState } from '@intafaced/contracts';
import { merchantNotFound } from '../merchant-ownership.js';
import type { MerchantTeamRead } from '../merchant-team-read.js';
import { SHUT } from '../owner-pay-grant-recheck.js';
import { PayError, type PayService } from '../payment-service.js';
import { PortalError } from './errors.js';

const TERMS_VERSION_ENV = 'PAY_MERCHANT_TERMS_VERSION';
const TERMS_URL_ENV = 'PAY_MERCHANT_TERMS_URL';

export interface MerchantTermsConfig {
  readonly version: string;
  readonly url: string;
}

const VERSION = /^[A-Za-z0-9._-]{1,64}$/;

export function readMerchantTerms(env: Record<string, string | undefined>): MerchantTermsConfig | null {
  const version = env[TERMS_VERSION_ENV]?.trim() ?? '';
  const url = env[TERMS_URL_ENV]?.trim() ?? '';
  if (!version && !url) return null;
  if (!version || !url) throw new Error(`${TERMS_VERSION_ENV} and ${TERMS_URL_ENV} are set together or not at all. Refusing to boot.`);
  if (!VERSION.test(version))
    throw new Error(`${TERMS_VERSION_ENV} must be 1 to 64 letters, digits, dots, dashes or underscores. Refusing to boot.`);
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch (cause) {
    throw new Error(`${TERMS_URL_ENV} must be an absolute URL. Refusing to boot.`, { cause });
  }
  if (parsed.protocol !== 'https:') throw new Error(`${TERMS_URL_ENV} must be an https URL. Refusing to boot.`);
  if (/^test/i.test(version) && env.APP_ENV !== 'dev' && env.APP_ENV !== 'test')
    throw new Error(
      `${TERMS_VERSION_ENV} is a TEST version but APP_ENV=${env.APP_ENV ?? '(unset)'} is not the local test stack (APP_ENV must be exactly "dev" or "test"). Refusing to boot.`,
    );
  return { version, url };
}

interface AcceptedRow {
  version: string;
  terms_url: string;
  accepted_at: Date;
}

export async function readTermsState(sql: Sql, config: MerchantTermsConfig | null, merchantId: string): Promise<MerchantTermsState> {
  if (!config) return { state: 'not_configured' };
  const rows = await sql<AcceptedRow[]>`
    SELECT version, terms_url, accepted_at FROM pay.merchant_terms_acceptances
     WHERE merchant_id = ${merchantId} AND version = ${config.version}`;
  const row = rows[0];
  if (!row) return { state: 'not_accepted', version: config.version, url: config.url };
  return { state: 'accepted', version: row.version, url: row.terms_url, acceptedAt: row.accepted_at.toISOString() };
}

export async function acceptTerms(
  deps: { sql: Sql; pay: Pick<PayService, 'getMerchant'>; team: MerchantTeamRead; config: MerchantTermsConfig | null },
  writer: { userId: string; scope: 'pay:write' | 'pay:onboard' },
  input: { merchantId: string; version: string },
): Promise<{ merchantId: string; version: string; acceptedAt: string }> {
  const merchant = await deps.pay.getMerchant(input.merchantId).catch((err: unknown) => {
    if (err instanceof PayError && err.code === 'pay.merchant_not_found') return null;
    throw err;
  });
  if (!merchant) throw merchantNotFound(input.merchantId);
  if (merchant.userId !== writer.userId) {
    if (await deps.team.activeRole(writer.userId, input.merchantId)) throw new PortalError('pay.team_role_forbidden', 'forbidden');
    throw merchantNotFound(input.merchantId);
  }
  if (SHUT.has(merchant.status)) throw new PortalError('pay.owner_grant_withdrawn', 'forbidden');
  if (!deps.config) throw new PortalError('pay.merchant_terms_unset', 'precondition');
  if (input.version !== deps.config.version) throw new PortalError('pay.merchant_terms_version_stale', 'conflict');
  await deps.sql`
    INSERT INTO pay.merchant_terms_acceptances (merchant_id, version, terms_url, accepted_by, actor_scope)
    VALUES (${input.merchantId}, ${input.version}, ${deps.config.url}, ${writer.userId}, ${writer.scope})
    ON CONFLICT (merchant_id, version) DO NOTHING`;
  const state = await readTermsState(deps.sql, deps.config, input.merchantId);
  if (state.state !== 'accepted') throw new Error('merchant terms acceptance was not recorded');
  return { merchantId: input.merchantId, version: state.version, acceptedAt: state.acceptedAt };
}
