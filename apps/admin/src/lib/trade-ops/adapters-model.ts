/**
 * The SBE adapter's own status as the founder console shows it (SP-order-02): svc-ws's SBE tape consumers, read through
 * svc-edge's `/admin/trade-ops/adapters/status`, with its own read state. Plain data, no money: the adapter carries
 * market data only.
 */

export interface SbeConsumerRow {
  readonly id: string;
  readonly marketId: string;
  readonly connectedAt: string;
  readonly framesSent: number;
  readonly lastSequence: string | null;
}

export interface SbeStatus {
  readonly codecLinked: boolean;
  readonly consumers: readonly SbeConsumerRow[];
  readonly asOf: string;
}

export type AdapterHalf<T> =
  | { readonly read: 'ok'; readonly data: T }
  | { readonly read: 'refused' | 'unknown'; readonly code: string; readonly error: string; readonly key: string | null };

export interface AdapterStatus {
  readonly sbe: AdapterHalf<SbeStatus>;
  readonly asOf: string;
}

const text = (v: unknown): v is string => typeof v === 'string' && v.length > 0;
const count = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

function half<T>(raw: unknown, parse: (r: Record<string, unknown>) => T | null): AdapterHalf<T> | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.read === 'ok') {
    const data = parse(r);
    return data ? { read: 'ok', data } : null;
  }
  if ((r.read === 'refused' || r.read === 'unknown') && text(r.code) && typeof r.error === 'string') {
    return { read: r.read, code: r.code, error: r.error, key: text(r.key) ? r.key : null };
  }
  return null;
}

function parseSbe(r: Record<string, unknown>): SbeStatus | null {
  if (typeof r.codecLinked !== 'boolean' || !Array.isArray(r.consumers) || !text(r.asOf)) return null;
  const consumers: SbeConsumerRow[] = [];
  for (const c of r.consumers as unknown[]) {
    const x = c && typeof c === 'object' ? (c as Record<string, unknown>) : null;
    if (!x || !text(x.id) || !text(x.marketId) || !text(x.connectedAt) || !count(x.framesSent)) return null;
    if (!(x.lastSequence === null || text(x.lastSequence))) return null;
    consumers.push({ id: x.id, marketId: x.marketId, connectedAt: x.connectedAt, framesSent: x.framesSent, lastSequence: x.lastSequence });
  }
  return { codecLinked: r.codecLinked, consumers, asOf: r.asOf };
}

export function parseAdapterStatus(raw: unknown): AdapterStatus | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const sbe = half(r.sbe, parseSbe);
  if (!sbe || !text(r.asOf)) return null;
  return { sbe, asOf: r.asOf };
}
