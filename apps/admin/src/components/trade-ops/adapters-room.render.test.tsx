import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parseAdapterStatus, type AdapterStatus } from '@/lib/trade-ops/adapters-model';
import { AdaptersRoom } from './adapters-room';

const AS_OF = '2026-11-07T00:00:00.000Z';
const WIRE = {
  sbe: {
    read: 'ok',
    codecLinked: true,
    consumers: [{ id: 'sbe-1', marketId: 'm-1', connectedAt: AS_OF, framesSent: 2, lastSequence: '17' }],
    asOf: AS_OF,
  },
  asOf: AS_OF,
};

describe('SBE room', () => {
  it('shows each SBE consumer as the adapter reported it', () => {
    const status = parseAdapterStatus(WIRE) as AdapterStatus;
    expect(status).not.toBeNull();
    const html = renderToStaticMarkup(<AdaptersRoom status={status} />);
    expect(html).toContain('aria-label="SBE consumers" data-read="ok"');
    expect(html).toContain('data-consumer="sbe-1"');
    expect(html).toMatch(/data-col="last-sequence">17</);
    expect(html).not.toContain('FIX');
    // The adapter carries market data only: no money or risk column.
    const headers = [...html.matchAll(/<th[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]!).join(' ');
    expect(headers).not.toMatch(/balance|greeks|delta|margin/i);
    expect(html).not.toMatch(/\byet\b/i);
  });

  it('a refused read says why by code and shows no rows', () => {
    const status = parseAdapterStatus({
      ...WIRE,
      sbe: {
        read: 'refused',
        code: 'ws_status_unconfigured',
        key: 'WS_STATUS_READ_SECRET',
        error: 'WS_STATUS_READ_SECRET is unpublished.',
      },
    }) as AdapterStatus;
    const html = renderToStaticMarkup(<AdaptersRoom status={status} />);
    expect(html).toContain('aria-label="SBE consumers" data-read="refused"');
    expect(html).toContain('ws_status_unconfigured');
    expect(html).not.toContain('data-consumer=');
    expect(html.match(/role="alert"/g)).toHaveLength(1);
  });

  it('refuses a malformed answer rather than guessing', () => {
    expect(parseAdapterStatus({ ...WIRE, sbe: { read: 'ok', consumers: 'x' } })).toBeNull();
    expect(parseAdapterStatus({ sbe: WIRE.sbe })).toBeNull();
  });
});
