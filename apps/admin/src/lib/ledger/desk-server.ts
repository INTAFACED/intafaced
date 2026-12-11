import 'server-only';
import { upstreamCodeOf, type AdminSessionConfig, type FounderSession } from '@/lib/founder-session';
import { deskSearch, parseDeskAnswer, type LedgerDeskAnswer, type LedgerDeskRead } from './desk';

export type LedgerDeskOutcome =
  { readonly ok: true; readonly answer: LedgerDeskAnswer } | { readonly ok: false; readonly code: string; readonly status: number };

const TIMEOUT_MS = 8_000;

export async function readLedgerDesk(
  founder: { readonly session: FounderSession; readonly config: AdminSessionConfig },
  read: LedgerDeskRead,
  query: Readonly<Record<string, string>>,
): Promise<LedgerDeskOutcome> {
  const search = deskSearch(read, query);
  let upstream: Response;
  let text: string;
  try {
    upstream = await fetch(`${founder.config.edgeUrl}/admin/ledger/${read}${search ? `?${search}` : ''}`, {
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
  const answer = parseDeskAnswer(read, query, body);
  return answer ? { ok: true, answer } : { ok: false, code: 'admin.upstream_invalid', status: 502 };
}
