import { pqSendKey } from './post-quantum-api';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const slot = (owner: string, account: string) => `pq-send-unknown:${owner.toLowerCase()}:${account.toLowerCase()}`;

function keptPqSendKey(owner: string, account: string, storage: Store = localStorage): string | null {
  try {
    const kept = storage.getItem(slot(owner, account));
    return kept !== null && kept.startsWith(`pq-send:${owner.toLowerCase()}:`) ? kept : null;
  } catch {
    return null;
  }
}

export function holdPqSendKey(owner: string, account: string, now: number, storage: Store = localStorage): string | null {
  const key = keptPqSendKey(owner, account, storage) ?? pqSendKey(owner, now);
  try {
    storage.setItem(slot(owner, account), key);
  } catch {
    return null;
  }
  return keptPqSendKey(owner, account, storage) === key ? key : null;
}

export function forgetPqSendKey(owner: string, account: string, key: string, storage: Store = localStorage): void {
  try {
    if (storage.getItem(slot(owner, account)) === key) storage.removeItem(slot(owner, account));
  } catch {
  }
}
