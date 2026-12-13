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
      props(
        'protocol',
        view('protocol', [failed('protocol.chain', { message: 'svc-protocol did not answer.' }), failed('protocol.audit')]),
      ),
    );
    expect(html).toContain('Could not load chain status');
    expect(html).toContain('Could not load audit status');
    expect(html).toContain('As of 03:00:00 UTC');
    expect(html).toContain('svc-protocol did not answer.');
    expect(html).not.toMatch(/protocol\.chainStatus/);
  });
});

describe('token section', () => {
  it('a refused token read shows the plain permission sentence and no figure, while the others still render', () => {
    const html = render(
      props(
        'more',
        view('more', [
          failed('token.burned', {
            forbidden: true,
            message:
              'Your console session does not have token read permission: svc-token did not accept your founder session for this read (it needs token:read).',
          }),
          okOutcome('more', 'token.epoch', { epoch: 3 }),
        ]),
      ),
    );
    expect(html).toContain('Could not load burned supply');
    expect(html).toContain('Your console session does not have token read permission');
    expect(html).toMatch(/<dt>Next epoch<\/dt><dd>3<\/dd>/);
  });
});

describe('protocol ops desk', () => {
  const CHAIN = {
    reachable: false,
    configuredChainId: 84532,
    observedChainId: null,
    blockNumber: null,
    suiteConfigured: false,
    suiteDeployed: false,
    tokenFactoryConfigured: false,
    tokenFactoryDeployed: false,
    refusalCode: 'protocol.chain_unconfigured',
    reason: 'no rpc url configured',
    usable: false,
    launchUsable: false,
  };
  it('a reachable test chain is labelled as a test network, never INTACHAIN, and the audit reads "no"', () => {
    const html = render(
      props(
        'protocol',
        view('protocol', [
          okOutcome('protocol', 'protocol.chain', { ...CHAIN, reachable: true, observedChainId: 84532, blockNumber: '55' }),
          okOutcome('protocol', 'protocol.audit', {
            id: 'smart-accounts-internal',
            kind: 'internal',
            packagePath: 'services/svc-protocol/audit',
            artifactHash: `0x${'a'.repeat(64)}`,
            signedBy: null,
            signedAt: null,
            audited: false,
          }),
        ]),
      ),
    );
    expect(html).toContain('Base Sepolia test network');
    expect(html).toContain('Testnet only.');
    expect(html).toMatch(/<dt>Audited by an outside firm<\/dt><dd>no<\/dd>/);
    expect(html).not.toMatch(/Base[^<]*INTACHAIN network is live/);
  });
  it('has no actions at all: no form, no request, no export of a record', () => {
    const html = render(props('protocol', view('protocol', [okOutcome('protocol', 'protocol.chain', CHAIN)])));
    expect(html).not.toContain('request-form');
    expect(html).not.toContain('control-desk');
    expect(html).not.toContain('export-csv');
  });
});
