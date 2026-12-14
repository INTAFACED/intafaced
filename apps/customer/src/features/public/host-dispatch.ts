import { isPlaceholderAddress } from '../../shared/reference';

const HOST_DISPATCH_RECEIPT = '/host-dispatch.json';
const HOST_ROLES = ['apex', 'app', 'join'] as const;
type HostRole = (typeof HOST_ROLES)[number];
const RECEIPT_SCHEMA_VERSION = 1;

type HostRow = { role: HostRole; host: string | null; result: string };
export type HostDispatchView = {
  source: 'receipt' | 'host.receipt_missing' | 'host.receipt_invalid' | 'host.receipt_unreadable';
  checkedAt: string | null;
  everyHost: string | null;
  rows: HostRow[];
  lastGood: { checkedAt: string; staleSince: string | null } | null;
  test: boolean;
};

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null);
const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

function unreadable(source: Exclude<HostDispatchView['source'], 'receipt'>): HostDispatchView {
  return {
    source,
    checkedAt: null,
    everyHost: null,
    rows: HOST_ROLES.map((role) => ({ role, host: null, result: source })),
    lastGood: null,
    test: false,
  };
}

function hostDispatchView(body: unknown): HostDispatchView {
  const receipt = record(body);
  const hosts = Array.isArray(receipt?.hosts) ? receipt.hosts.map(record) : null;
  const checkedAt = text(receipt?.checkedAt);
  if (!receipt || receipt.schemaVersion !== RECEIPT_SCHEMA_VERSION || !hosts || hosts.some((host) => !host) || !checkedAt) {
    return unreadable('host.receipt_invalid');
  }
  const test = receipt.test === true;
  if (
    !test &&
    hosts.some((host) => {
      const value = text(host?.host);
      return value !== null && (value.startsWith('http:') || isPlaceholderAddress(value));
    })
  )
    return unreadable('host.receipt_invalid');
  const code = (value: unknown) => {
    const result = text(value);
    return result === 'served' || result?.startsWith('host.') ? result : null;
  };
  const everyHost = code(hosts.find((host) => host?.role === 'all')?.result);
  const rows = HOST_ROLES.map((role): HostRow => {
    const host = hosts.find((row) => row?.role === role);
    return { role, host: text(host?.host), result: code(host?.result) ?? everyHost ?? 'host.not_checked' };
  });
  const good = record(receipt.lastGood);
  const goodAt = text(good?.checkedAt);
  return {
    source: 'receipt',
    checkedAt,
    everyHost,
    rows,
    lastGood: goodAt ? { checkedAt: goodAt, staleSince: text(good?.staleSince) } : null,
    test,
  };
}

const TIMEOUT_MS = 10_000;

async function readHostDispatch(fetcher: typeof fetch = globalThis.fetch.bind(globalThis)): Promise<HostDispatchView> {
  let response: Response;
  try {
    response = await fetcher(HOST_DISPATCH_RECEIPT, {
      cache: 'no-store',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return unreadable('host.receipt_unreadable');
  }
  if (!response.ok || !(response.headers.get('content-type') ?? '').includes('json')) return unreadable('host.receipt_missing');
  try {
    return hostDispatchView(await response.json());
  } catch {
    return unreadable('host.receipt_invalid');
  }
}

let read: Promise<HostDispatchView> | undefined;
export const hostDispatchOnce = () => (read ??= readHostDispatch());
