import { hexOf } from '@intafaced/feature-kit';
import { LINK_VAULT_ABI, linkId } from '@intafaced/personal-pay-vault';
import { lower, USDC_ABI } from '@intafaced/pretend-chain';
import { decodeFunctionData, parseTransaction, type Hex } from 'viem';
import type { Book, Deal } from './book.js';

/** The number that a call takes somebody's money away with. What stops that or brings it back takes none. */
function numberIn(book: Book, to: string, data: Hex): Hex | undefined {
  if (to === lower(book.usdc.address)) {
    const { functionName, args } = decodeFunctionData({ abi: USDC_ABI, data });
    return functionName === 'transferWithAuthorization' ? args[5] : undefined;
  }
  if (to !== lower(book.vault.address)) return undefined;
  const { functionName, args } = decodeFunctionData({ abi: LINK_VAULT_ABI, data });
  if (functionName === 'claim') return args[0];
  if (functionName !== 'open') return undefined;
  const [sender, claimKey, amount, expiresAt] = args;
  return linkId({ chainId: book.world.chainId, vault: book.vault.address }, { sender, claimKey, amount, expiresAt });
}
/** What a transaction pays that one of our services hands to the network. Undefined: it moves nothing away from anybody. */
export function whoPays(raw: unknown, book: Book): Deal | undefined {
  if (typeof raw !== 'string') return undefined;
  const { to, data } = parseTransaction(hexOf(raw));
  if (!to || data === undefined) return undefined;
  const number = numberIn(book, lower(to), data);
  return number === undefined ? undefined : book.deals.find((deal) => deal.numbers.includes(lower(number)));
}
