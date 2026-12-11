import type { Sql } from 'postgres';
import type { ProductAvailability, SaleChannel } from '@intafaced/contracts';
import { MerchantOpsError } from '../merchant-ops/errors.js';
import { assertPermission, type MerchantCaller } from '../merchant-ops/roles.js';
import { storeNotFound } from '../stores/stores.js';
import { assertWriter, productNotFound, UUID } from './products.js';

export class ProductAvailabilities {
  constructor(private readonly sql: Sql) {}

  async get(caller: MerchantCaller, productId: string): Promise<ProductAvailability> {
    assertPermission(caller, 'products.read');
    if (!UUID.test(productId)) throw productNotFound();
    const sql = this.sql;
    const [product] = await sql`
      SELECT 1 FROM pay.catalog_products WHERE id = ${productId}::uuid AND merchant_id = ${caller.merchantId}`;
    if (!product) throw productNotFound();
    const rows = await sql<Array<{ id: string; name: string; status: 'active' | 'archived'; off: SaleChannel[] }>>`
      SELECT s.id, s.name, s.status,
             coalesce(array_agg(u.channel) FILTER (WHERE u.channel IS NOT NULL), '{}')::text[] AS off
        FROM pay.stores s
        LEFT JOIN pay.catalog_product_unavailable u ON u.store_id = s.id AND u.product_id = ${productId}::uuid
       WHERE s.merchant_id = ${caller.merchantId}
       GROUP BY s.id
       ORDER BY s.created_at, s.id`;
    return {
      productId,
      stores: rows.map((row) => ({
        storeId: row.id,
        name: row.name,
        status: row.status,
        channels: {
          online: !row.off.includes('online'),
          in_person: !row.off.includes('in_person'),
          invoice: !row.off.includes('invoice'),
        },
      })),
    };
  }

  async set(
    caller: MerchantCaller,
    input: { productId: string; storeId: string; channel: SaleChannel; sold: boolean },
  ): Promise<ProductAvailability> {
    assertWriter(caller);
    if (!UUID.test(input.productId)) throw productNotFound();
    await this.sql.begin(async (tx) => {
      const [store] = await tx<Array<{ status: 'active' | 'archived' }>>`
        SELECT status FROM pay.stores WHERE id = ${input.storeId}::uuid AND merchant_id = ${caller.merchantId} FOR SHARE`;
      if (!store) throw storeNotFound();
      if (store.status !== 'active') throw new MerchantOpsError('pay.store_archived', 'precondition');
      const [product] = await tx`
        SELECT 1 FROM pay.catalog_products WHERE id = ${input.productId}::uuid AND merchant_id = ${caller.merchantId} FOR SHARE`;
      if (!product) throw productNotFound();
      if (input.sold)
        await tx`
          DELETE FROM pay.catalog_product_unavailable
           WHERE product_id = ${input.productId}::uuid AND store_id = ${input.storeId}::uuid AND channel = ${input.channel}`;
      else
        await tx`
          INSERT INTO pay.catalog_product_unavailable (product_id, store_id, channel, set_by)
          VALUES (${input.productId}::uuid, ${input.storeId}::uuid, ${input.channel}, ${caller.userId})
          ON CONFLICT (product_id, store_id, channel) DO NOTHING`;
    });
    return this.get(caller, input.productId);
  }
}
