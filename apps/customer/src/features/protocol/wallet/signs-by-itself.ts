import type { Eip1193Provider } from '../../../shared/eip1193';

const unasked = new WeakSet<Eip1193Provider>();

/** Only the app's own TEST wallets that ask no passkey (`noPasskey`) are put here. A wallet that announces itself can't join. */
export const letSignByItself = (provider: Eip1193Provider): void => void unasked.add(provider);
