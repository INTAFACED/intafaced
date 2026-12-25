import type { DiscoveredWallet, Eip1193Provider } from '../../../shared/eip1193';
import type { SignRequest } from './eip1193';

const unasked = new WeakSet<Eip1193Provider>();

/** Only the app's own TEST wallets that ask no passkey (`noPasskey`) are put here. A wallet that announces itself can't join. */
export const letSignByItself = (provider: Eip1193Provider): void => void unasked.add(provider);
export const signsByItself = (wallet: Pick<DiscoveredWallet, 'provider'> | null): boolean =>
  wallet !== null && unasked.has(wallet.provider);

const OPENING_TYPES: ReadonlySet<string> = new Set(['HyperliquidTransaction:ApproveAgent', 'HyperliquidTransaction:ApproveBuilderFee']);
const OPENING_KINDS: ReadonlySet<unknown> = new Set(['approve_agent', 'approve_builder_fee']);

/**
 * What a person signs once before the first order: the connection to the exchange, the trading key and our fee. None of it moves money.
 * Everything else a wallet signs or sends, a withdrawal and a move included, keeps the window that shows it first.
 */
export function opensTrading(request: SignRequest): boolean {
  if (request.kind === 'message') return request.opens === 'trading';
  if (request.kind !== 'typedData') return false;
  const { domain, primaryType, message } = request.typedData;
  if (domain.name === 'HyperliquidSignTransaction') return OPENING_TYPES.has(primaryType);
  return domain.name === 'INTAFACED Practice' && primaryType === 'Action' && OPENING_KINDS.has(message.kind);
}
