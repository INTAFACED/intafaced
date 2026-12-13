import type { EventBus, Subscription } from '@intafaced/events';
import type { HubLogger } from '../depth/hub.js';
import type { TradeHub } from './hub.js';

export interface TradeSourceOptions {
  readonly bus: EventBus;
  readonly hub: TradeHub;
  readonly durable: string;
  readonly log?: HubLogger;
}

export async function subscribeTradeTape(options: TradeSourceOptions): Promise<Subscription> {
  const { bus, hub, durable, log } = options;

  return bus
    .subscribe(
      'orderFilled',
      (payload) => {
        hub.ingest(payload);
      },
      { durable },
    )
    .then((sub) => {
      log?.info({ durable, subject: 'orderFilled' }, 'ws: trade tape subscribed');
      return sub;
    });
}
