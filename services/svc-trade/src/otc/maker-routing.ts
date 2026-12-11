import { logRefusalSpec } from '../refusal-spec-log.js';

export const OTC_MAKER_ROUTING_SOCKET = 'socket.otc-maker-routing' as const;

export const OTC_MAKER_ROUTING_RESIDUAL =
  'Sending this OTC trade to an outside maker is not available yet. Only the platform can be the counterparty.';

export type OtcMakerRoutingCounterparty = 'platform' | 'maker';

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
