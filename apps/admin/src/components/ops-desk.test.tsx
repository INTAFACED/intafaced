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
