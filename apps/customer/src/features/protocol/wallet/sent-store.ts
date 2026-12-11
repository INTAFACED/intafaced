export interface SentRecord {
  hash: string;
  sentAt: number;
  kind: 'send' | 'speedUp' | 'cancel' | 'other';
  label?: string;
  replaces?: string;
}

const LIMIT = 50;
const keyFor = (chainId: number, address: string) => `intafaced.wallet.sent.${chainId}.${address.toLowerCase()}`;

function store(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

const HASH = /^0x[0-9a-fA-F]{64}$/;

export function readSent(chainId: number, address: string): SentRecord[] {
  try {
    const raw = store()?.getItem(keyFor(chainId, address));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (entry): entry is SentRecord =>
        typeof entry === 'object' &&
        entry !== null &&
        HASH.test((entry as SentRecord).hash) &&
        typeof (entry as SentRecord).sentAt === 'number' &&
        ['send', 'speedUp', 'cancel', 'other'].includes((entry as SentRecord).kind) &&
        ((entry as SentRecord).replaces === undefined || HASH.test((entry as SentRecord).replaces!)) &&
        ((entry as SentRecord).label === undefined || typeof (entry as SentRecord).label === 'string'),
    );
  } catch {
    return [];
  }
}

export function recordSent(chainId: number, address: string, record: SentRecord): void {
  try {
    const next = [record, ...readSent(chainId, address).filter((entry) => entry.hash.toLowerCase() !== record.hash.toLowerCase())];
    store()?.setItem(keyFor(chainId, address), JSON.stringify(next.slice(0, LIMIT)));
  } catch {
  }
}
