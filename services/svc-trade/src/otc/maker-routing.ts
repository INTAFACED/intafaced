/**
 * Maker-routed OTC settle — SOCKET §13 `socket.otc-maker-routing`.
 *
 * Platform-principal settle is real (marketMakerMakerFill). Routing a bound
 * fill to an external maker needs an owner-published routing recipe + ledger
 * path. Until then, settle must refuse by name — never invent a maker book.
 */

import { logRefusalSpec } from '../refusal-spec-log.js';

export const OTC_MAKER_ROUTING_SOCKET = 'socket.otc-maker-routing' as const;

export const OTC_MAKER_ROUTING_RESIDUAL =
  'Sending this OTC trade to an outside maker is not available yet. Only the platform can be the counterparty.';

export type OtcMakerRoutingCounterparty = 'platform' | 'maker';

/**
 * Owner-published routing recipe for the OTC socket.
 *
 * This is deliberately only a counterparty declaration. It does not name a
 * maker book, account, or settlement path; those remain refuse-closed until
 * the external-maker ledger recipe exists.
 */
export type OtcMakerRoutingRecipe = {
  readonly published: true;
  readonly counterparty: OtcMakerRoutingCounterparty;
};

export function otcMakerRoutingStatus() {
  logRefusalSpec('trade.otc_settle_refused');
  return {
    published: false as const,
    socket: OTC_MAKER_ROUTING_SOCKET,
    residual: OTC_MAKER_ROUTING_RESIDUAL,
  };
}
