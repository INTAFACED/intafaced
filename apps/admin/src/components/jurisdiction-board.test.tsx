import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MODULE_IDS, SHIPPED_BUSINESS_BLOCKS, regionsWithEntries } from '@intafaced/config';
import { JurisdictionBoard } from './jurisdiction-board';

/** The effective-rules table's cells for one module row, as served: module, planes, custody, default, then each named region. */
function effectiveRow(html: string, module: string): string[] {
  const table = html.slice(html.indexOf('Effective rules'));
  const row = new RegExp(`<tr><td class="adm-key">${module}</td>(.*?)</tr>`).exec(table);
  if (!row) throw new Error(`no effective-rules row for ${module}`);
  return [module, ...[...row[1]!.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((m) => m[1]!)];
}

function statusIn(cell: string): string {
  const statuses = [...cell.matchAll(/>(open|restricted|blocked)</g)].map((m) => m[1]);
  expect(statuses, cell).toHaveLength(1);
  return statuses[0]!;
}

describe('jurisdiction board: the effective-rules table agrees with the region block (#11456)', () => {
  const html = renderToStaticMarkup(<JurisdictionBoard />);
  const regions = regionsWithEntries();
  const blocked = SHIPPED_BUSINESS_BLOCKS.map((b) => b.region);

  it('ships at least one region-wide block, or this test could not fail', () => {
    expect(blocked).toEqual(expect.arrayContaining(['US', 'CA-ON']));
    for (const region of blocked) expect(regions).toContain(region);
  });

  it('shows every module BLOCKED, marked as the region block, in a region blocked region-wide', () => {
    for (const module of MODULE_IDS) {
      const cells = effectiveRow(html, module);
      for (const region of blocked) {
        const cell = cells[4 + regions.indexOf(region)]!;
        expect(statusIn(cell), `${module} in ${region}`).toBe('blocked');
        expect(cell, `${module} in ${region}`).toContain('region block');
      }
    }
  });

  it('keeps an unblocked region on its own rule: GB trade is the restricted override, GB bank the open default', () => {
    const gb = 4 + regions.indexOf('GB');
    const trade = effectiveRow(html, 'trade')[gb]!;
    expect(statusIn(trade)).toBe('restricted');
    expect(trade).toContain('override');
    const bank = effectiveRow(html, 'bank')[gb]!;
    expect(statusIn(bank)).toBe('open');
    expect(bank).not.toContain('region block');
  });
});
