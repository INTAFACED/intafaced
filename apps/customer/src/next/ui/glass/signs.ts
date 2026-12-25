/**
 * The sending engine prompts the wallet during `send()` and `reply({ code })`.
 * If a move still stands at `needs.what === 'signature'` afterwards, wait for an explicit user press
 * instead of opening another wallet prompt automatically.
 */
import type { Money } from '../../plug/money.ts';

export function sign(_money: Money, _id: string): Promise<void> {
  return Promise.resolve();
}
