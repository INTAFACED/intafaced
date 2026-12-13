import 'server-only';
import { edgeCall, explainRefusal, type FounderCallContext, type FounderCallResult, type RefusalView } from '@/lib/desk';
import { treasuryHolder, treasuryReadTransport, treasuryWriteTransport } from '@/lib/ledger';

export function restoreWritesParked(ctx: FounderCallContext): RefusalView | null {
  const transport = treasuryReadTransport();
  if ('reason' in transport) return { ...explainRefusal('admin.ledger_unconfigured', 503, false), body: transport.reason };
  const holder = treasuryHolder(transport.token);
  if (holder === null)
    return {
      title: 'This console cannot tell whose treasury credential it holds',
      body: 'svc-ops records the founder the treasury credential belongs to as the one who ran a restore step, and this console cannot read that founder from the credential. Nothing is sent rather than record it under a name nobody checked.',
      next: 'Issue the console a treasury credential that names its founder (a signed token with their id).',
      code: 'admin.treasury_holder_unreadable',
      changed: 'no',
    };
  if (holder !== ctx.session.userId.toLowerCase())
    return {
      title: 'Restore steps go out under the treasury credential, which is not yours',
      body: 'svc-ops records the founder the treasury credential belongs to as the one who ran a restore step. That is another founder on this console, so nothing is sent rather than record your step under their name.',
      next: 'Ask the founder who holds the treasury credential to do this step, or have it issued to you.',
      code: 'admin.treasury_holder_mismatch',
      changed: 'no',
    };
  return null;
}

export async function restoreTreasuryCall<T>(
  founderUserId: string,
  procedure: string,
  input: unknown,
  parse: (raw: unknown) => T | null,
): Promise<FounderCallResult<T>> {
  const transport = treasuryWriteTransport(founderUserId);
  if ('blocked' in transport) return { kind: 'unavailable', uncertain: false, requestId: null };
  return edgeCall(transport, 'ops', procedure, 'POST', input, parse, { timeoutMs: 20_000 });
}
