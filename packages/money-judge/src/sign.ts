import type { ToSign } from '@intafaced/personal-pay-contract';
import { hexOf } from '@intafaced/feature-kit';
import type { Hex } from 'viem';
import type { Human } from './people.js';

/** Signs the words of one of our services as the app does. */
export function signWords(who: Human, { typedData: d }: Pick<ToSign, 'typedData'>): Promise<Hex> {
  const { EIP712Domain: _, ...types } = d.types;
  const domain = { ...d.domain, verifyingContract: hexOf(d.domain.verifyingContract) };
  return who.wallet.signTypedData({ domain, types, primaryType: d.primaryType, message: d.message });
}
