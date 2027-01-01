/**
 * Dollars into trading over Circle. The wallet signs twice: that Circle's contract may take exactly this amount once, and then the one transaction that has
 * it taken. The permission's number is made from the move's own key, so the same move takes the money once, however often it is sent.
 */
import {
  CIRCLE_PERMISSION_SECONDS,
  CircleDepositRefusedError,
  circleDepositCall,
  circlePermission,
  type CircleDepositAsk,
} from '@intafaced/venue-hyperliquid/circle-deposit';
import type { VenueCircleRoute } from '@intafaced/contracts/protocol-venue-account';
import type { SignRequest, SignResult } from '../../../../features/protocol/plain';
import { walletTypedData } from '../../../../features/trade/venue-api';
import type { Entry } from './book';
import type { Call } from './send';

/** One that runs out while the wallet still has the transaction would fail there and cost the network's fee, so it is signed anew before that. */
const LEFT_S = 15 * 60;
type Signed = { readonly signature: string; readonly until: number };
export type Permitted = Signed | Exclude<SignResult, { status: 'signed' | 'sent' }>;
interface Deposit {
  readonly route: VenueCircleRoute;
  readonly units: bigint;
  readonly one: Pick<Entry, 'owner' | 'key' | 'signature' | 'until'>;
  readonly now: number;
}
const askOf = ({ route, units, one }: Deposit, until: number): CircleDepositAsk => ({
  route,
  owner: one.owner,
  units,
  key: one.key,
  validBeforeSec: until,
});

/** The signed permission of this move: the one it has, or a new one. Throws where too little would arrive: nothing is signed then. */
export async function permitted(
  deposit: Deposit,
  sign: (request: SignRequest, chainId: number) => Promise<SignResult>,
): Promise<Permitted> {
  const { one, route } = deposit;
  const nowSec = Math.floor(deposit.now / 1000);
  if (one.signature !== null && one.until !== null && one.until > nowSec + LEFT_S) return { signature: one.signature, until: one.until };
  const until = nowSec + CIRCLE_PERMISSION_SECONDS;
  const typedData = walletTypedData(circlePermission(askOf(deposit, until), nowSec));
  const signed = await sign({ kind: 'typedData', typedData }, route.chainId);
  if (signed.status === 'signed') return { signature: signed.signature, until };
  return signed.status === 'sent' ? { status: 'failed', reason: 'wallet_error', message: 'Your wallet didn’t sign it.' } : signed;
}
/** The transaction that has Circle take it, for the account of the same wallet. */
export function callOver(deposit: Deposit, { signature, until }: Signed): Call {
  const { to, data } = circleDepositCall(askOf(deposit, until), signature, Math.floor(deposit.now / 1000));
  return { to, data, value: '0x0', chainId: deposit.route.chainId };
}
export const isTooLittle = (error: unknown): boolean => error instanceof CircleDepositRefusedError && error.reason === 'too_small';
