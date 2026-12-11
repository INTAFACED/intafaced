import { describe, expect, it } from 'vitest';
import { recordingSql } from './sql-recorder.testkit.js';
import { VendorService } from './vendor-service.js';

describe('listedVendors limit unset refuse', () => {


  it('listedVendors refuses an unset limit before reading, and asks the database for no more than the published page', async () => {
    const { sql, queries } = recordingSql();
    const vendors = new VendorService(sql, { entitlementOf: async () => ({ tierName: 'TEST', vendorSlots: 1 }) });
    await expect(vendors.listedVendors()).rejects.toMatchObject({ code: 'market.listed_vendors_list_limit_unset' });
    await expect(vendors.listedVendors({})).rejects.toMatchObject({ code: 'market.listed_vendors_list_limit_unset' });
    expect(queries).toEqual([]);

    await expect(vendors.listedVendors({ limit: 20 })).resolves.toEqual([]);
    const page = queries.find((q) => q.text.includes('FROM market.vendors v'));
    expect(page?.text).toMatch(/LIMIT \$\d+$/);
    expect(page?.values.at(-1)).toBe(20);
    queries.length = 0;
    await vendors.listedVendors({ limit: 500 });
    expect(queries.find((q) => q.text.includes('FROM market.vendors v'))?.values.at(-1)).toBe(50);
  });
});
