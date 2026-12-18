import { trace } from '@opentelemetry/api';
import { runActiveSpan } from '@intafaced/telemetry';

const tracer = trace.getTracer('svc-indexer');
const BASE = { 'intafaced.module': 'indexer', 'intafaced.plane': 'protocol', 'intafaced.custodial': false };

export function withSpan<T>(name: string, fn: () => Promise<T>): Promise<T> {
  return runActiveSpan({ tracer, name, attributes: BASE }, async (span) => {
    const result = await fn();
    const stats = result as { blocksApplied?: number; reorgs?: number; blocksOrphaned?: number } | null;
    if (stats && typeof stats === 'object') {
      if (typeof stats.blocksApplied === 'number') span.setAttribute('intafaced.blocks_applied', stats.blocksApplied);
      if (typeof stats.reorgs === 'number') span.setAttribute('intafaced.reorgs', stats.reorgs);
      if (typeof stats.blocksOrphaned === 'number') span.setAttribute('intafaced.blocks_orphaned', stats.blocksOrphaned);
    }
    return result;
  });
}

export function withReadSpan<T>(name: string, market: string | null, fn: () => Promise<T>): Promise<T> {
  return runActiveSpan(
    { tracer, name, attributes: { ...BASE, ...(market ? { 'intafaced.market': market } : {}) }, recordErrorCode: false },
    fn,
  );
}
