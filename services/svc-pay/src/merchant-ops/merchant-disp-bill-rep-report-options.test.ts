import { describe, expect, it } from 'vitest';
import { PAY_EXPORT_KINDS } from '@intafaced/contracts';
import { resolveExportColumns } from './exports.js';
import { MerchantOpsError } from './errors.js';
import { reportOptions, zonedFilters, zonedMidnight } from './merchant-disp-bill-rep-report-options.js';
import type { MerchantCaller } from './roles.js';

const caller = (role: MerchantCaller['role']): MerchantCaller => ({
  merchantId: 'm',
  userId: 'u',
  role,
  viaApiKey: false,
  interactive: true,
});
const NOW = new Date('2026-12-10T00:00:00Z');

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(MerchantOpsError);
    return (e as MerchantOpsError).code;
  }
  throw new Error('expected a refusal');
}

describe('M-rep-01 zoned report periods', () => {


  it('starts the export on the requested day when local midnight is skipped (America/Santiago, 6 Sep 2026)', () => {
    const filters = zonedFilters({}, { fromDay: '2026-09-06', toDay: '2026-09-06', timeZone: 'America/Santiago' }, NOW);
    expect(filters).toEqual({ from: '2026-09-06T04:00:00.000Z', to: '2026-09-07T03:00:00.000Z' });
    expect(zonedMidnight('2026-09-06', 'America/Santiago').getTime()).toBe(Date.parse('2026-09-06T04:00:00Z'));
  });

  it('a skipped midnight in an older year begins the day at the transition (America/Sao_Paulo, 4 Nov 2018)', () => {
    expect(zonedMidnight('2018-11-04', 'America/Sao_Paulo').toISOString()).toBe('2018-11-04T03:00:00.000Z');
  });

  it('a repeated midnight begins the day at its first occurrence (America/Havana, 1 Nov 2026)', () => {
    expect(zonedMidnight('2026-11-01', 'America/Havana').toISOString()).toBe('2026-11-01T04:00:00.000Z');
  });



  it('refuses an impossible report end day rather than rolling it into the next month', () => {
    expect(
      code(() => zonedFilters({}, { fromDay: '2026-02-01', toDay: '2026-02-30', timeZone: 'UTC' }, new Date('2026-03-10T00:00:00Z'))),
    ).toBe('pay.export_filter_invalid');
    expect(code(() => zonedFilters({}, { fromDay: '2026-04-01', toDay: '2026-04-31', timeZone: 'Asia/Makassar' }, NOW))).toBe(
      'pay.export_filter_invalid',
    );
  });
});

describe('M-rep-01 report options', () => {
  it('lists every kind with its date basis and exactly the columns the role may pick', () => {
    for (const role of ['owner', 'admin', 'finance', 'developer', 'viewer'] as const) {
      const o = reportOptions(caller(role));
      expect(o.formats).toEqual(['csv']);
      expect(o.kinds.map((k) => k.kind)).toEqual([...PAY_EXPORT_KINDS]);
      for (const k of o.kinds) expect(k.columns).toEqual(resolveExportColumns(k.kind, role, undefined));
    }
    const viewerFees = reportOptions(caller('viewer')).kinds.find((k) => k.kind === 'fees')!;
    expect(viewerFees.columns).not.toContain('fee_bps');
    expect(reportOptions(caller('owner')).kinds.find((k) => k.kind === 'payments')!.dateBasis).toBe('created');
  });
});
