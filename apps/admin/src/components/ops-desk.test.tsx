import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { OpsDeskView, type OpsDeskViewProps } from './ops-desk';
import { DESKS, allReads } from '@/lib/ops-desk/catalog';
import { readData } from '@/lib/ops-desk/model';
import type { DeskView, OpsDeskId, ReadOutcome } from '@/lib/ops-desk/types';

const ME = '11111111-1111-4111-8111-111111111111';
const AT = '2026-10-17T03:00:00.000Z';

function okOutcome(deskId: OpsDeskId, readId: string, raw: unknown): ReadOutcome {
  const spec = allReads(DESKS[deskId]).find((r) => r.id === readId)!;
  const data = readData(spec, raw);
  if (!data) throw new Error(`fixture for ${readId} does not read`);
  return { id: readId, asOf: AT, part: { kind: 'ok', data } };
}
const failed = (readId: string, over: Record<string, unknown> = {}): ReadOutcome => ({
  id: readId,
  asOf: AT,
  part: { kind: 'failed', message: 'svc-bank refused this read.', code: null, notBuilt: false, forbidden: false, ...over },
});
const view = (deskId: OpsDeskId, outcomes: ReadOutcome[]): DeskView => ({
  deskId,
  asOf: AT,
  reads: Object.fromEntries(outcomes.map((o) => [o.id, o])),
});
const props = (deskId: OpsDeskId, v: DeskView | null, over: Partial<OpsDeskViewProps> = {}): OpsDeskViewProps => ({
  spec: DESKS[deskId],
  view: v,
  loading: false,
  userId: ME,
  openKey: null,
  onOpen: () => undefined,
  onRefresh: () => undefined,
  ...over,
});
const render = (p: OpsDeskViewProps) => renderToStaticMarkup(<OpsDeskView {...p} />);

const POOL = {
  id: 'pool-1',
  assetId: 'USDC',
  kind: 'flexible',
  name: 'Flexible USDC',
  aprBps: 450,
  termDays: null,
  minDeposit: '10.00000000',
};

describe('bank desk', () => {
  it('shows a list with its count, formatted exactly, and the time it was read', () => {
    const html = render(props('bank', view('bank', [okOutcome('bank', 'bank.pools', [POOL])])));
    expect(html).toContain('Flexible USDC');
    expect(html).toContain('4.50%');
    expect(html).toContain('10.00000000');
    expect(html).toContain('1 row');
    expect(html).toContain('As of 03:00:00 UTC');
  });
});

describe('p2p desk', () => {
  it('folds the fiat currency table behind its count and CSV export, with every row still one click away', () => {
    const fiat = Array.from({ length: 119 }, (_, i) => ({
      code: `C${String(i).padStart(2, '0')}`,
      name: `Currency ${i}`,
      symbol: '¤',
      minorUnits: 2,
    }));
    const html = render(props('p2p', view('p2p', [okOutcome('p2p', 'p2p.fiat', fiat)])));
    const block = html.slice(html.indexOf('data-testid="read-p2p.fiat"'));
    expect(block).toContain('119 rows');
    expect(block).toContain('data-testid="export-csv"');
    expect(block).toMatch(/<details data-testid="list-collapsed"><summary>Show all 119 rows<\/summary>/);
    expect(block.indexOf('export-csv')).toBeLessThan(block.indexOf('<table'));
    expect(block).toContain('Currency 118');
  });
  it('leaves work lists such as disputes and offers open', () => {
    for (const spec of allReads(DESKS.p2p)) if (spec.id !== 'p2p.fiat') expect(spec.collapsed, spec.id).toBeUndefined();
  });
});

describe('plain "could not load" for a service that does not answer', () => {
  it('names the read in plain words, with the time it was tried, and still shows its neighbours', () => {
    const html = render(
      props('p2p', view('p2p', [failed('p2p.counts', { message: 'svc-p2p did not answer.' }), failed('p2p.dispute-rate')])),
    );
    expect(html).toContain('Could not load P2P counts');
    expect(html).toContain('Could not load the dispute rate');
    expect(html).toContain('As of 03:00:00 UTC');
    expect(html).toContain('svc-p2p did not answer.');
    expect(html).not.toMatch(/ops\.counts/);
  });
  it('a refused read shows the plain permission sentence and no figure, while the others still render', () => {
    const html = render(
      props(
        'bank',
        view('bank', [
          failed('bank.pools', { forbidden: true, message: 'Your console session does not have bank read permission.' }),
          okOutcome('bank', 'bank.health', { ok: true, service: 'svc-bank' }),
        ]),
      ),
    );
    expect(html).toContain('Earn pools offered: refused your session');
    expect(html).toContain('Your console session does not have bank read permission.');
    expect(html).toMatch(/<dt>Service<\/dt><dd>svc-bank<\/dd>/);
  });
});
