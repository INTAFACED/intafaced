/**
 * Who may say that nothing was sent. Nothing here works that out from a list, a number or what a page remembers: our service closes the press, and every
 * other open one that means the same, and says whether one of them ever went in. What is closed doesn't go in any more, from any tab or device.
 */
import { visitNow } from './leaving';
import type { ClientFailure, NothingSent, NotKnown, WaitsFor } from './provider-client';

/** One press. A new one has a new `id`, also for the same payment. */
export interface Press {
  readonly id: string;
  readonly wallet: string;
  readonly nonce: number;
  /** What it does, as our service writes it down. Null: that can't be said, so each one of its number may be it. */
  readonly call: string | null;
}
type Close = (chainId: number, press: Press) => Promise<{ readonly isOut: boolean } | null>;

/** It may be out, or on its way, or it isn't: nobody can say yet. Asking again tells. */
export const LOST: NotKnown = { ok: false, failure: 'down' };

const proven = (failure: ClientFailure, waits?: WaitsFor): NothingSent => ({
  ok: false,
  failure,
  nothingSent: true as NothingSent['nothingSent'],
  ...(waits ? { waits } : {}),
});

/** Our service hands nothing in there, and nobody else does it for a wallet that we made. So nobody has to be asked. */
export const NOT_THERE: NothingSent = proven('real_network');

/** It doesn't go out, for this reason. `visit`: the one it was pressed in. For somebody who left nobody is asked. */
export async function nothingSent(
  close: Close,
  { chainId, press, visit }: { readonly chainId: number; readonly press: Press; readonly visit: number },
  failure: ClientFailure,
  waits?: WaitsFor,
): Promise<NothingSent | NotKnown> {
  if (visitNow() !== visit) return LOST;
  const said = await close(chainId, press).catch(() => null);
  return said?.isOut === false && visitNow() === visit ? proven(failure, waits) : LOST;
}
