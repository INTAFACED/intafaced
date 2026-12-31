import { hexOf } from '@intafaced/feature-kit';
import type { ToSign } from '@intafaced/personal-pay-contract';
import type { Hex } from 'viem';
import type { Human } from '../people.js';

/** What a wallet does with the words that a service gives it, as the app hands them over. */
export function signWords(who: Human, { typedData: d }: Pick<ToSign, 'typedData'>): Promise<Hex> {
  const { EIP712Domain: _, ...types } = d.types;
  const domain = { ...d.domain, verifyingContract: hexOf(d.domain.verifyingContract) };
  return who.wallet.signTypedData({ domain, types, primaryType: d.primaryType, message: d.message });
}
