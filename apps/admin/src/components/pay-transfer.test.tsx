import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RecordView } from './pay-transfer';
import type { OwnFetch } from '@/lib/ops-desk/own-server';

const AT = '2026-10-18T03:00:00.000Z';
const html = (result: OwnFetch) => renderToStaticMarkup(<RecordView result={result} />);
const fail = (status: number | null): OwnFetch => ({ ok: false, status, code: null });

describe('the transfer record view', () => {
  it('401: tells the founder to sign in again, not that the server is unreachable', () => {
    const out = html(fail(401));
    expect(out).toContain('Your founder session has ended; sign in again');
    expect(out).not.toContain('could not reach');
  });
  it('400: says it is not a transfer id this desk can look up', () => {
    expect(html(fail(400))).toContain('That isn’t a transfer id this desk can look up');
  });
  it('404: says the desk is switched off', () => {
    expect(html(fail(404))).toContain('This desk is switched off');
  });
  it('500 says the own server failed; no reply says it could not be reached', () => {
    expect(html(fail(500))).toContain('own server failed on this read');
    expect(html(fail(null))).toContain('could not reach its own server');
  });
  it('a service refusal keeps its sentence and code', () => {
    const out = html({
      ok: true,
      outcome: {
        id: 'x',
        asOf: AT,
        part: {
          kind: 'failed',
          message: 'No such transfer, in words.',
          code: 'bank.ops_transfer_not_found',
          notBuilt: false,
          forbidden: false,
        },
      },
    });
    expect(out).toContain('No such transfer, in words.');
    expect(out).toContain('Code: bank.ops_transfer_not_found');
  });
});
