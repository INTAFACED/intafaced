import 'server-only';
import { upstreamCodeOf, type AdminSessionConfig, type FounderSession } from '@/lib/founder-session';
import { parseLookupAnswer, type LedgerLookupAnswer, type LedgerLookupQuery } from '@/lib/ledger-lookup';

export type LedgerLookupOutcome =
  { readonly ok: true; readonly answer: LedgerLookupAnswer } | { readonly ok: false; readonly code: string; readonly status: number };

const TIMEOUT_MS = 6_000;

export async function readLedgerLookup(
  founder: { readonly session: FounderSession; readonly config: AdminSessionConfig },
  query: LedgerLookupQuery,
): Promise<LedgerLookupOutcome> {
  const path =
    'txId' in query
      ? `/admin/ledger/transactions/${query.txId}`
      : `/admin/ledger/trace?businessKey=${encodeURIComponent(query.businessKey)}`;
  let upstream: Response;
  let text: string;
  try {
    upstream = await fetch(`${founder.config.edgeUrl}${path}`, {
      method: 'GET',
      headers: { accept: 'application/json', authorization: `Bearer ${founder.session.accessToken}` },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    text = await upstream.text();
  } catch {
    return { ok: false, code: 'admin.upstream_unavailable', status: 503 };
  }
  const body: unknown = (() => {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return null;
    }
  })();
  if (!upstream.ok) {
    const status = upstream.status >= 400 && upstream.status < 600 ? upstream.status : 502;
    return { ok: false, code: upstreamCodeOf(body) ?? `http.${status}`, status };
  }
  const answer = parseLookupAnswer(query, body);
  return answer ? { ok: true, answer } : { ok: false, code: 'admin.upstream_invalid', status: 502 };
}
