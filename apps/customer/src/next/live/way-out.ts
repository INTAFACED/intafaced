/** Of the engine, what closing, turning, cancelling and a stop need beside the files of the page (`base/way-out.ts`). */
import { signerHere, walletSignerHere } from '../../features/protocol/plain';
import { bringWayOut } from '../base/way-out';
import { bringRarer } from './orders/rarer-later';
import type { Store } from './store';

const PARTS = [
  // First what signs: without it no order of any kind leaves.
  signerHere,
  walletSignerHere,
  () => import('../../features/protocol/embedded-wallet/own-close'),
  bringRarer,
  () => import('./orders/at-once'),
  () => import('./orders/spread-send'),
];

/** From the moment somebody is signed in. Whoever only looks around has nothing to close. What it returns ends it. */
export function keepWayOut(userId: Store<string | null>): () => void {
  let over: (() => void) | null = null;
  const look = (): void => {
    if (userId.read() !== null) over ??= bringWayOut(PARTS);
  };
  const stop = userId.watch(look);
  look();
  return () => {
    stop();
    over?.();
  };
}
