import { z } from 'zod';
import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { assistantReview, type AssistantReview } from '@intafaced/contracts/identity-assistant-procedures';
import type { STRATEGY_RUNS_START } from '@intafaced/contracts/trade-strategy-runs-procedures';

/** `over`: that job goes on never again. Null: not reviewed as it stands now. It throws where nobody can say. */
export type ReviewRead = (userId: string, id: string) => Promise<AssistantReview | 'over' | null>;
const reply = z.strictObject({ userId: z.uuid(), id: z.uuid(), review: assistantReview });
export function createReviewRead(
  base: string,
  secret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): ReviewRead {
  const sign = serviceCallSigner({ service: 'svc-trade', audience: 'svc-identity', legacySecret: secret, s2s });
  return async (userId, id) => {
    const url = new URL('/internal/assistant-review/' + encodeURIComponent(userId) + '/' + encodeURIComponent(id), base);
    const response = await fetch(url, {
      redirect: 'error',
      headers: sign('', { method: 'GET', url, contentType: '' }),
      signal: AbortSignal.timeout(3000),
    });
    if (response.status === 410) return 'over';
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('No answer about the reviewed job');
    const data = reply.parse(await response.json());
    return data.userId === userId && data.id === id ? data.review : null;
  };
}
const connectionsReply = z.strictObject({ userId: z.uuid(), stop: z.boolean(), connections: z.array(z.uuid()) });
export function createConnectionControl(base: string, secret: string, s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined) {
  const sign = serviceCallSigner({ service: 'svc-trade', audience: 'svc-identity', legacySecret: secret, s2s });
  return async (userId: string, stop: boolean) => {
    const url = new URL('/internal/assistant-connections', base);
    const body = JSON.stringify({ userId, stop });
    const contentType = 'application/json';
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      body,
      headers: { 'content-type': contentType, ...sign(body, { method: 'POST', url, contentType }) },
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) throw new Error('No answer for the connected assistants');
    const data = connectionsReply.parse(await response.json());
    if (data.userId !== userId || data.stop !== stop) throw new Error('Could not confirm connected assistants');
    return data.connections;
  };
}

/** Only a run of an idea is reviewed there: one that follows a trader has terms of its own. */
type Start = Exclude<z.output<typeof STRATEGY_RUNS_START.input>, { source: 'trader' }>;
/** Lab owns the immutable test version. The run ID is the job ID across retries, tabs and devices. */
export function matchesReview({ testId, idea, limits }: AssistantReview, input: Omit<Start, 'signed'>): boolean {
  const l = input.limits;
  return (
    input.runId === input.assistantJob &&
    input.source === 'strategy' &&
    input.testId === testId &&
    input.symbol === idea.market + '-PERP' &&
    input.intervalMs === (idea.interval === '1m' ? 60_000 : 3_600_000) &&
    input.stopPercent === idea.stopPercent &&
    input.money === idea.money &&
    input.orderValue === idea.order &&
    input.endsAt === limits.until &&
    input.beside.length === 0 &&
    l.markets.length === 1 &&
    l.markets[0] === input.symbol &&
    l.maxOrder === idea.order &&
    l.maxOpen === limits.maxOpen &&
    l.maxLeverage === limits.maxLeverage &&
    l.dailyLoss === limits.dailyLoss &&
    l.totalLoss === limits.totalLoss &&
    l.ordersPerMinute === limits.ordersPerMinute
  );
}
