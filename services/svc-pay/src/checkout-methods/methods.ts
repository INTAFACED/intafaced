import { createHash } from 'node:crypto';
import type { Sql } from 'postgres';
import type {
  CheckoutMethodOffer,
  CheckoutMethodRule,
  CheckoutMethods,
  CheckoutMethodsPreviewInput,
  CheckoutMethodsSaveInput,
} from '@intafaced/contracts';
import { CHECKOUT_METHODS, checkoutMethodRuleSchema } from '@intafaced/contracts/merchant-checkout-methods';
import { formatAmount, type Amount } from '@intafaced/ledger-client';
import { MerchantOpsError } from '../merchant-ops/errors.js';
import { iso } from '../merchant-ops/money.js';
import { compareDecimal } from '../registries/decimal.js';
import { assertPermission, type MerchantCaller } from '../merchant-ops/roles.js';
import { PayError } from '../payment-service/internal.js';
import { connectionOf, defaultRules, METHOD_CATALOGUE, offerFor, payableMethods, type MethodRails } from './catalogue.js';

interface MethodsRow {
  methods: unknown;
  version: number;
  updated_at: Date;
}

function savedRules(raw: unknown): CheckoutMethodRule[] | null {
  if (!Array.isArray(raw)) return null;
  const rules: CheckoutMethodRule[] = [];
  for (const item of raw) {
    const parsed = checkoutMethodRuleSchema.safeParse(item);
    if (!parsed.success) return null;
    rules.push(parsed.data);
  }
  const seen = new Set(rules.map((r) => r.method));
  if (seen.size !== rules.length || rules.length === 0) return null;
  for (const method of CHECKOUT_METHODS)
    if (!seen.has(method)) rules.push({ method, enabled: false, ruleAsset: null, minAmount: null, maxAmount: null });
  return rules;
}

async function savedRulesOf(sql: Sql, merchantId: string): Promise<CheckoutMethodRule[] | null> {
  const [row] = await sql<Array<{ methods: unknown }>>`SELECT methods FROM pay.checkout_methods WHERE merchant_id = ${merchantId}`;
  return row ? savedRules(row.methods) : null;
}

async function rulesOf(sql: Sql, merchantId: string, rails: MethodRails): Promise<CheckoutMethodRule[]> {
  return (await savedRulesOf(sql, merchantId)) ?? defaultRules(rails);
}

export async function checkoutMethodFor(
  sql: Sql,
  rails: MethodRails,
  input: { linkToken: string; geoCountry?: string; assetId?: string; amount?: Amount; method?: string },
  now: Date,
  options: { categoryLimited?: boolean } = {},
): Promise<string | undefined> {
  const country = input.geoCountry?.trim().toUpperCase();
  if (!country) return input.method;
  const tokenHash = createHash('sha256').update(input.linkToken).digest('hex');
  if (rails.size === 0) return input.method;
  const [link] = await sql<Array<{ merchant_id: string; amount: string | null; currency: string | null }>>`
    SELECT merchant_id, amount::text, currency FROM pay.payment_links
     WHERE token_hash = ${tokenHash} AND active
       AND (expires_at IS NULL OR expires_at >= ${now})
       AND (max_uses IS NULL OR uses < max_uses)`;
  const currency = link?.currency ?? input.assetId;
  if (!link || !currency) return input.method;
  const saved = await savedRulesOf(sql, link.merchant_id);
  if (!saved && (input.method !== undefined || (rails.size < 2 && !options.categoryLimited))) return input.method;
  const rules = saved ?? defaultRules(rails);
  if (!/^[A-Z]{2}$/.test(country)) {
    throw new PayError('Say which country you are paying from, as two letters', 'pay.routing_input_missing', { missing: ['geo'] });
  }
  const amount = link.amount ?? (input.amount !== undefined && input.amount > 0n ? formatAmount(input.amount) : undefined);
  const offer = offerFor(rules, rails, { country, currency, ...(amount ? { amount } : {}) });
  const payable = payableMethods(offer);
  if (input.method !== undefined) {
    const named = input.method.trim().toLowerCase();
    const picked = payable.find((m) => m === named);
    if (picked) return picked;
    throw new PayError('This business does not offer that payment method for this payment', 'pay.checkout_method_not_offered', { offer });
  }
  if (payable.length === 1) return payable[0];
  if (payable.length === 0) {
    throw new PayError('This business offers no payment method that can take this payment', 'pay.checkout_no_method', { offer });
  }
  throw new PayError('Choose how to pay', 'pay.checkout_method_required', { offer });
}

export class CheckoutMethodSettings {
  constructor(
    private readonly sql: Sql,
    private readonly rails: () => MethodRails,
  ) {}

  async get(caller: MerchantCaller): Promise<CheckoutMethods> {
    assertPermission(caller, 'profile.read');
    const [row] = await this.sql<MethodsRow[]>`
      SELECT methods, version, updated_at FROM pay.checkout_methods WHERE merchant_id = ${caller.merchantId}`;
    return this.view(row);
  }

  async preview(caller: MerchantCaller, input: CheckoutMethodsPreviewInput): Promise<CheckoutMethodOffer> {
    assertPermission(caller, 'profile.read');
    const rails = this.rails();
    return offerFor(await rulesOf(this.sql, caller.merchantId, rails), rails, input);
  }

  async save(caller: MerchantCaller, input: CheckoutMethodsSaveInput): Promise<{ methods: CheckoutMethods; replayed: boolean }> {
    assertPermission(caller, 'profile.manage');
    if (!caller.interactive) throw new MerchantOpsError('pay.checkout_methods_interactive_only', 'forbidden');
    for (const rule of input.methods) {
      if (rule.minAmount !== null && rule.maxAmount !== null && compareDecimal(rule.minAmount, rule.maxAmount) > 0)
        throw new MerchantOpsError('pay.checkout_method_rule_inverted', 'bad_request');
    }
    const hash = createHash('sha256')
      .update(JSON.stringify({ expectedVersion: input.expectedVersion, methods: input.methods }))
      .digest('hex');
    const outcome = await this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`pay.checkout_methods:${caller.merchantId}`}, 0))`;
      const read = async () => {
        const [current] = await tx<MethodsRow[]>`
          SELECT methods, version, updated_at FROM pay.checkout_methods WHERE merchant_id = ${caller.merchantId}`;
        return current;
      };
      const [earlier] = await tx<Array<{ request_hash: string }>>`
        SELECT request_hash FROM pay.checkout_method_saves
         WHERE merchant_id = ${caller.merchantId} AND request_id = ${input.requestId}::uuid`;
      if (earlier) {
        if (earlier.request_hash !== hash) throw new MerchantOpsError('pay.request_id_reused', 'conflict');
        return { row: await read(), replayed: true };
      }
      const row = await read();
      if ((row?.version ?? 0) !== input.expectedVersion) throw new MerchantOpsError('pay.checkout_methods_stale', 'conflict');
      const methods = tx.json(input.methods as never);
      const [saved] = row
        ? await tx<MethodsRow[]>`
            UPDATE pay.checkout_methods
               SET methods = ${methods}, version = version + 1, updated_by = ${caller.userId}, updated_at = now()
             WHERE merchant_id = ${caller.merchantId}
            RETURNING methods, version, updated_at`
        : await tx<MethodsRow[]>`
            INSERT INTO pay.checkout_methods (merchant_id, methods, updated_by)
            VALUES (${caller.merchantId}, ${methods}, ${caller.userId})
            RETURNING methods, version, updated_at`;
      await tx`
        INSERT INTO pay.checkout_method_saves (merchant_id, request_id, request_hash, version, saved_by)
        VALUES (${caller.merchantId}, ${input.requestId}::uuid, ${hash}, ${saved!.version}, ${caller.userId})`;
      return { row: saved, replayed: false };
    });
    return { methods: this.view(outcome.row), replayed: outcome.replayed };
  }

  private view(row: MethodsRow | undefined): CheckoutMethods {
    const rails = this.rails();
    const rules = row ? savedRules(row.methods) : null;
    return {
      status: row && rules ? 'saved' : 'default',
      version: row?.version ?? 0,
      updatedAt: row && rules ? iso(row.updated_at) : null,
      methods: (rules ?? defaultRules(rails)).map((rule) => ({
        rule,
        connection: connectionOf(rule.method, rails),
        currencies: METHOD_CATALOGUE[rule.method].currencies,
      })),
    };
  }
}
