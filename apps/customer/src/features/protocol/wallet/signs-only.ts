import type { Eip1193Provider } from '../../../shared/eip1193';

const only = new WeakSet<Eip1193Provider>();

/** Wallets of ours whose provider can't send a transaction yet. A wallet that announces itself is never in here. */
export const markSignsOnly = (provider: Eip1193Provider): void => void only.add(provider);
export const signsOnly = (provider: Eip1193Provider): boolean => only.has(provider) || true;
