import { describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { MarketError, VendorService, type VendorStatus } from './vendor-service.js';
import type { SlotEntitlementSource } from './stake-source.js';


const VENDOR = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';








describe('claimSlot — an unapproved vendor is refused without the stake gate', () => {
  /**
   * `myVendor` has already returned a row, and that row is stale on purpose:
   * it still says `approved`. The locked read is `applied`, `rejected`, or
   * `suspended`. Those three are decidable locally — the same way
   * `listingEligibility` answers them — so `entitlementOf` must not run.
   * A throw or a non-integer `vendorSlots` from that call would become
   * `market.stake_unavailable` and the router would map it to HTTP 500.
   */
  const VENDOR_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

  function vendorSql(lockedStatus: VendorStatus, events: string[]): Sql {
    const at = new Date('2026-01-01T00:00:00.000Z');
    const row = {
      id: VENDOR_ID,
      user_id: VENDOR,
      display_name: 'Acme',
      description: 'pending review',
      status: 'approved' as VendorStatus,
      created_at: at,
      updated_at: at,
    };

    const query = (strings: TemplateStringsArray): unknown[] => {
      const text = strings.join(' ');
      if (text.includes('FOR UPDATE') && text.includes('market.vendors')) {
        events.push('lock');
        return [{ id: row.id, status: lockedStatus }];
      }
      if (text.includes('user_id') && text.includes('market.vendors')) return [row];
      if (text.includes('market.vendor_slots')) return [];
      throw new Error(`unexpected sql: ${text.replace(/\s+/g, ' ').trim()}`);
    };

    const sql = (strings: TemplateStringsArray, ..._values: unknown[]) => Promise.resolve(query(strings));
    const begin = async (options: unknown, fn?: (tx: typeof sql) => Promise<unknown>) => {
      const callback = typeof options === 'function' ? (options as (tx: typeof sql) => Promise<unknown>) : fn;
      if (!callback) throw new Error('begin without a callback');
      return callback(sql);
    };
    return Object.assign(sql, { begin }) as Sql;
  }

  function stakeThatMustNotRun(events: string[]): SlotEntitlementSource {
    return {
      entitlementOf() {
        events.push('stake');
        throw new MarketError('Stake gate unavailable', 'market.stake_unavailable');
      },
    };
  }

  for (const status of ['applied', 'rejected', 'suspended'] as const) {
    it(`returns market.vendor_not_approved for ${status} even when entitlementOf throws`, async () => {
      const events: string[] = [];
      const service = new VendorService(vendorSql(status, events), stakeThatMustNotRun(events));

      await expect(service.claimSlot({ userId: VENDOR, ref: 'listing-1' })).rejects.toMatchObject({
        code: 'market.vendor_not_approved',
      });
      expect(events).toContain('lock');
      expect(events).not.toContain('stake');
    });
  }
});
