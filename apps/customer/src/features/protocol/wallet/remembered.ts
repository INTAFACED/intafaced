export const RESTORE_TIMEOUT_MS = 5_000;
const REMEMBER_KEY = 'if.web3.wallet';
let rememberedInPageForBlockedStorage: string | null = null;

/** The wallet this tab had connected, by its rdns, so that a reload finds it again. */
export function remembered(store: Pick<Storage, 'getItem'> | undefined): string | null {
  if (!store) return rememberedInPageForBlockedStorage;
  try {
    return store.getItem(REMEMBER_KEY);
  } catch {
    return rememberedInPageForBlockedStorage;
  }
}

export function remember(store: Pick<Storage, 'setItem' | 'removeItem'> | undefined, rdns: string | null) {
  rememberedInPageForBlockedStorage = rdns;
  try {
    if (rdns) store?.setItem(REMEMBER_KEY, rdns);
    else store?.removeItem(REMEMBER_KEY);
  } catch {}
}

export function browserStore(): Storage | undefined {
  try {
    return typeof sessionStorage === 'undefined' ? undefined : sessionStorage;
  } catch {
    return undefined;
  }
}
