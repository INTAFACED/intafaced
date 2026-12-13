import { createHash } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import type { MerchantPrice, PriceCreateInput, PricedProduct, PriceQuote, PriceReplaceInput, SaleChannel } from '@intafaced/contracts';
import { MerchantOpsError } from '../merchant-ops/errors.js';
import { iso, money } from '../merchant-ops/money.js';
import { decodeCursor, encodeCursor, requireLimit, toPage } from '../merchant-ops/pagination.js';
import { assertPermission, type MerchantCaller } from '../merchant-ops/roles.js';
import { storeNotFound } from '../stores/stores.js';
import { assertWriter, isUnique, productNotFound, UUID } from './products.js';
import { asAssetId } from '@intafaced/contracts/asset-id';

const MODE = 'live' as const;

interface PriceRow {
  id: string;
  product_id: string;
  request_hash: string;
  billing: MerchantPrice['billing'];
  kind: MerchantPrice['kind'];
  asset_id: string;
  amount: string | null;
  min_amount: string | null;
  max_amount: string | null;
  is_default: boolean;
  status: 'active' | 'archived';
  replaces_id: string | null;
  created_by: string;
  created_at: Date;
  cursor_ts: string;
}

const FIELDS = (sql: Sql | TransactionSql) => sql`
  id, product_id, request_hash, billing, kind, asset_id, amount::text, min_amount::text, max_amount::text, is_default,
  status, replaces_id, created_by, created_at, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts`;

const optionalMoney = (value: string | null) => (value === null ? null : money(value));

const view = (row: PriceRow): MerchantPrice => ({
  id: row.id,
  productId: row.product_id,
  billing: row.billing,
  kind: row.kind,
  assetId: asAssetId(row.asset_id),
  amount: optionalMoney(row.amount),
  minAmount: optionalMoney(row.min_amount),
  maxAmount: optionalMoney(row.max_amount),
  isDefault: row.is_default,
  status: row.status,
  replacesId: row.replaces_id,
  createdAt: iso(row.created_at),
  createdBy: row.created_by,
});

const priceNotFound = () => new MerchantOpsError('pay.price_not_found', 'not_found');

interface PricedRow extends PriceRow {
  product_key: string;
  product_name: string;
  product_status: 'active' | 'archived';
}

const PRICED = (sql: Sql | TransactionSql) => sql`
  pr.id, pr.product_id, pr.request_hash, pr.billing, pr.kind, pr.asset_id, pr.amount::text, pr.min_amount::text,
  pr.max_amount::text, pr.is_default, pr.status, pr.replaces_id, pr.created_by, pr.created_at,
  to_char(pr.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_ts,
  p.product_key, p.name AS product_name, p.status AS product_status`;

const pricedView = (row: PricedRow): PricedProduct => ({
  price: view(row),
  product: { id: row.product_id, productKey: row.product_key, name: row.product_name, status: row.product_status },
});

function positive(raw: string): bigint {
  let value: bigint;
  try {
    value = parseAmount(raw);
  } catch (cause) {
    throw new MerchantOpsError('pay.price_amount_invalid', 'bad_request', { cause });
  }
  if (value <= 0n) throw new MerchantOpsError('pay.price_amount_invalid', 'bad_request');
  return value;
}

function amountsOf(input: PriceCreateInput): { amount: string | null; min: string | null; max: string | null } {
  if (input.kind === 'fixed') {
    if (input.minAmount !== undefined || input.maxAmount !== undefined)
      throw new MerchantOpsError('pay.price_bounds_not_fixed', 'bad_request');
    if (input.amount === undefined) throw new MerchantOpsError('pay.price_amount_required', 'bad_request');
    return { amount: formatAmount(positive(input.amount)), min: null, max: null };
  }
  if (input.billing !== 'one_time') throw new MerchantOpsError('pay.price_customer_chosen_one_time', 'bad_request');
  if (input.amount !== undefined) throw new MerchantOpsError('pay.price_amount_not_chosen', 'bad_request');
  if (input.minAmount === undefined || input.maxAmount === undefined)
    throw new MerchantOpsError('pay.price_bounds_required', 'bad_request');
  const min = positive(input.minAmount);
  const max = positive(input.maxAmount);
  if (max < min) throw new MerchantOpsError('pay.price_bounds_invalid', 'bad_request');
  return { amount: null, min: formatAmount(min), max: formatAmount(max) };
}

function requestHash(
  input: PriceCreateInput,
  amounts: { amount: string | null; min: string | null; max: string | null },
  replacesId?: string,
): string {
  const canonical = {
    productId: input.productId.toLowerCase(),
    billing: input.billing,
    kind: input.kind,
    assetId: input.assetId,
    ...amounts,
    ...(replacesId ? { replacesId: replacesId.toLowerCase() } : {}),
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

export class ProductPrices {
  constructor(private readonly sql: Sql) {}

  async list(caller: MerchantCaller, input: { productId: string; limit?: number | undefined; cursor?: string | undefined }) {
    assertPermission(caller, 'products.read');
    const limit = requireLimit(input.limit);
    const after = decodeCursor(input.cursor);
    if (after && !UUID.test(after.key)) throw new MerchantOpsError('pay.cursor_invalid', 'bad_request');
    await this.product(this.sql, caller, input.productId);
    const sql = this.sql;
    const rows = await sql<PriceRow[]>`
      SELECT ${FIELDS(sql)} FROM pay.catalog_prices
       WHERE merchant_id = ${caller.merchantId} AND product_id = ${input.productId}::uuid
         ${after ? sql`AND (created_at, id) > ((${after.ts}::text)::timestamptz, ${after.key}::uuid)` : sql``}
       ORDER BY created_at, id
       LIMIT ${limit + 1}`;
    return toPage(rows, limit, view, (row) => encodeCursor(row.cursor_ts, row.id));
  }

  async create(caller: MerchantCaller, input: PriceCreateInput): Promise<{ price: MerchantPrice; replayed: boolean }> {
    assertWriter(caller);
    const amounts = amountsOf(input);
    const hash = requestHash(input, amounts);
    const replay = await this.replay(this.sql, caller, input.requestId, hash);
    if (replay) return { price: replay, replayed: true };
    try {
      return await this.sql.begin(async (tx) => {
        const product = await this.product(tx, caller, input.productId, true);
        if (product.status !== 'active') throw new MerchantOpsError('pay.product_archived', 'precondition');
        const [current] = await tx<Array<{ id: string }>>`
          SELECT id FROM pay.catalog_prices WHERE product_id = ${input.productId}::uuid AND is_default`;
        return { price: await this.insert(tx, caller, input, amounts, hash, { isDefault: !current, replacesId: null }), replayed: false };
      });
    } catch (err) {
      if (isUnique(err, 'catalog_prices_request_once')) {
        const raced = await this.replay(this.sql, caller, input.requestId, hash);
        if (raced) return { price: raced, replayed: true };
      }
      throw err;
    }
  }

  async setDefault(caller: MerchantCaller, input: { productId: string; priceId: string }): Promise<MerchantPrice> {
    assertWriter(caller);
    return this.sql.begin(async (tx) => {
      const product = await this.product(tx, caller, input.productId, true);
      if (product.status !== 'active') throw new MerchantOpsError('pay.product_archived', 'precondition');
      const [price] = await tx<PriceRow[]>`
        SELECT ${FIELDS(tx)} FROM pay.catalog_prices
         WHERE id = ${input.priceId}::uuid AND product_id = ${input.productId}::uuid AND merchant_id = ${caller.merchantId}`;
      if (!price) throw priceNotFound();
      if (price.status !== 'active') throw new MerchantOpsError('pay.price_archived', 'precondition');
      if (price.is_default) return view(price);
      await tx`
        UPDATE pay.catalog_prices SET is_default = false, updated_at = now()
         WHERE product_id = ${input.productId}::uuid AND is_default`;
      const rows = await tx<PriceRow[]>`
        UPDATE pay.catalog_prices SET is_default = true, updated_at = now() WHERE id = ${input.priceId}::uuid
        RETURNING ${FIELDS(tx)}`;
      return view(rows[0]!);
    });
  }

  async replace(
    caller: MerchantCaller,
    input: PriceReplaceInput,
  ): Promise<{ price: MerchantPrice; replaced: MerchantPrice; replayed: boolean }> {
    assertWriter(caller);
    const { priceId, ...details } = input;
    if (!UUID.test(priceId)) throw priceNotFound();
    const amounts = amountsOf(details);
    const hash = requestHash(details, amounts, priceId);
    const replayed = async (db: Sql | TransactionSql) => {
      const made = await this.replay(db, caller, input.requestId, hash);
      if (!made) return null;
      const [old] = await db<PriceRow[]>`
        SELECT ${FIELDS(db)} FROM pay.catalog_prices WHERE id = ${made.replacesId}::uuid AND merchant_id = ${caller.merchantId}`;
      return { price: made, replaced: view(old!), replayed: true };
    };
    const prior = await replayed(this.sql);
    if (prior) return prior;
    try {
      return await this.sql.begin(async (tx) => {
        const product = await this.product(tx, caller, details.productId, true);
        const raced = await replayed(tx);
        if (raced) return raced;
        if (product.status !== 'active') throw new MerchantOpsError('pay.product_archived', 'precondition');
        const [old] = await tx<PriceRow[]>`
          SELECT ${FIELDS(tx)} FROM pay.catalog_prices
           WHERE id = ${priceId}::uuid AND product_id = ${details.productId}::uuid AND merchant_id = ${caller.merchantId}
           FOR UPDATE`;
        if (!old) throw priceNotFound();
        if (old.status !== 'active') throw new MerchantOpsError('pay.price_archived', 'precondition');
        const archived = await tx<PriceRow[]>`
          UPDATE pay.catalog_prices SET status = 'archived', is_default = false, updated_at = now() WHERE id = ${priceId}::uuid
          RETURNING ${FIELDS(tx)}`;
        const price = await this.insert(tx, caller, details, amounts, hash, { isDefault: old.is_default, replacesId: priceId });
        return { price, replaced: view(archived[0]!), replayed: false };
      });
    } catch (err) {
      if (isUnique(err, 'catalog_prices_request_once')) {
        const raced = await replayed(this.sql);
        if (raced) return raced;
      }
      throw err;
    }
  }

  async usage(caller: MerchantCaller, priceId: string): Promise<{ priceId: string; openSubscriptions: number }> {
    const { price } = await this.get(caller, priceId);
    const [row] = await this.sql<Array<{ open: number }>>`
      SELECT count(*)::int AS open FROM pay.subscriptions
       WHERE price_id = ${price.id}::uuid AND merchant_id = ${caller.merchantId} AND status IN ('active', 'paused')`;
    return { priceId: price.id, openSubscriptions: row?.open ?? 0 };
  }

  async get(caller: MerchantCaller, priceId: string): Promise<PricedProduct> {
    assertPermission(caller, 'products.read');
    if (!UUID.test(priceId)) throw priceNotFound();
    const sql = this.sql;
    const [row] = await sql<PricedRow[]>`
      SELECT ${PRICED(sql)} FROM pay.catalog_prices pr JOIN pay.catalog_products p ON p.id = pr.product_id
       WHERE pr.id = ${priceId}::uuid AND pr.merchant_id = ${caller.merchantId}`;
    if (!row) throw priceNotFound();
    return pricedView(row);
  }

  async choices(
    caller: MerchantCaller,
    input: {
      billing?: MerchantPrice['billing'] | undefined;
      kind?: MerchantPrice['kind'] | undefined;
      assetId?: string | undefined;
      amount?: string | undefined;
      limit?: number | undefined;
      cursor?: string | undefined;
    },
  ) {
    assertPermission(caller, 'products.read');
    const limit = requireLimit(input.limit);
    const after = decodeCursor(input.cursor);
    if (after && !UUID.test(after.key)) throw new MerchantOpsError('pay.cursor_invalid', 'bad_request');
    const sql = this.sql;
    const rows = await sql<PricedRow[]>`
      SELECT ${PRICED(sql)} FROM pay.catalog_prices pr JOIN pay.catalog_products p ON p.id = pr.product_id
       WHERE pr.merchant_id = ${caller.merchantId} AND p.mode = ${MODE} AND p.status = 'active' AND pr.status = 'active'
         ${input.billing ? sql`AND pr.billing = ${input.billing}` : sql``}
         ${input.kind ? sql`AND pr.kind = ${input.kind}` : sql``}
         ${input.assetId ? sql`AND pr.asset_id = ${input.assetId}` : sql``}
         ${input.amount !== undefined ? sql`AND pr.amount = ${formatAmount(positive(input.amount))}::numeric` : sql``}
         ${after ? sql`AND (pr.created_at, pr.id) < ((${after.ts}::text)::timestamptz, ${after.key}::uuid)` : sql``}
       ORDER BY pr.created_at DESC, pr.id DESC
       LIMIT ${limit + 1}`;
    return toPage(rows, limit, pricedView, (row) => encodeCursor(row.cursor_ts, row.id));
  }

  async quote(
    caller: MerchantCaller,
    input: { priceId: string; amount?: string | undefined; storeId?: string | undefined; channel?: SaleChannel | undefined },
  ): Promise<PriceQuote> {
    assertPermission(caller, 'products.read');
    const sql = this.sql;
    const [row] = await sql<Array<PriceRow & { product_status: 'active' | 'archived' }>>`
      SELECT ${FIELDS(sql)}, (SELECT p.status FROM pay.catalog_products p WHERE p.id = product_id) AS product_status
        FROM pay.catalog_prices WHERE id = ${input.priceId}::uuid AND merchant_id = ${caller.merchantId}`;
    if (!row || !row.product_status) throw priceNotFound();
    if (row.product_status !== 'active') throw new MerchantOpsError('pay.product_archived', 'precondition');
    if (row.status !== 'active') throw new MerchantOpsError('pay.price_archived', 'precondition');
    if (input.storeId && input.channel) await this.soldAt(caller, row.product_id, input.storeId, input.channel);
    const answer = (amount: string): PriceQuote => ({ priceId: row.id, assetId: asAssetId(row.asset_id), amount, billing: row.billing });
    if (row.kind === 'fixed') {
      if (input.amount !== undefined) throw new MerchantOpsError('pay.price_amount_not_chosen', 'bad_request');
      return answer(money(row.amount));
    }
    if (input.amount === undefined) throw new MerchantOpsError('pay.price_amount_required', 'bad_request');
    const chosen = positive(input.amount);
    if (chosen < parseAmount(row.min_amount!)) throw new MerchantOpsError('pay.price_amount_below_minimum', 'bad_request');
    if (chosen > parseAmount(row.max_amount!)) throw new MerchantOpsError('pay.price_amount_above_maximum', 'bad_request');
    return answer(formatAmount(chosen));
  }

  private async soldAt(caller: MerchantCaller, productId: string, storeId: string, channel: SaleChannel): Promise<void> {
    const [store] = await this.sql<Array<{ status: 'active' | 'archived'; off: boolean }>>`
      SELECT status, EXISTS (
               SELECT 1 FROM pay.catalog_product_unavailable
                WHERE product_id = ${productId}::uuid AND store_id = s.id AND channel = ${channel}) AS off
        FROM pay.stores s WHERE id = ${storeId}::uuid AND merchant_id = ${caller.merchantId}`;
    if (!store) throw storeNotFound();
    if (store.status !== 'active') throw new MerchantOpsError('pay.store_archived', 'precondition');
    if (store.off) throw new MerchantOpsError('pay.product_not_sold_here', 'precondition');
  }

  private async insert(
    tx: TransactionSql,
    caller: MerchantCaller,
    input: PriceCreateInput,
    amounts: { amount: string | null; min: string | null; max: string | null },
    hash: string,
    mark: { isDefault: boolean; replacesId: string | null },
  ): Promise<MerchantPrice> {
    const rows = await tx<PriceRow[]>`
      INSERT INTO pay.catalog_prices
        (merchant_id, product_id, request_id, request_hash, billing, kind, asset_id, amount, min_amount, max_amount,
         is_default, replaces_id, created_by)
      VALUES
        (${caller.merchantId}, ${input.productId}::uuid, ${input.requestId}::uuid, ${hash}, ${input.billing}, ${input.kind},
         ${input.assetId}, ${amounts.amount}::numeric, ${amounts.min}::numeric, ${amounts.max}::numeric, ${mark.isDefault},
         ${mark.replacesId}::uuid, ${caller.userId})
      RETURNING ${FIELDS(tx)}`;
    return view(rows[0]!);
  }

  private async product(db: Sql | TransactionSql, caller: MerchantCaller, productId: string, lock = false) {
    if (!UUID.test(productId)) throw productNotFound();
    const [row] = await db<Array<{ id: string; status: 'active' | 'archived' }>>`
      SELECT id, status FROM pay.catalog_products
       WHERE id = ${productId}::uuid AND merchant_id = ${caller.merchantId}
       ${lock ? db`FOR UPDATE` : db``}`;
    if (!row) throw productNotFound();
    return row;
  }

  private async replay(db: Sql | TransactionSql, caller: MerchantCaller, requestId: string, hash: string) {
    const [row] = await db<PriceRow[]>`
      SELECT ${FIELDS(db)} FROM pay.catalog_prices WHERE merchant_id = ${caller.merchantId} AND request_id = ${requestId}::uuid`;
    if (!row) return null;
    if (row.request_hash !== hash) throw new MerchantOpsError('pay.request_id_reused', 'conflict');
    return view(row);
  }
}
