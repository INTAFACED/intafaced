import type { QuantLiveOrderType, QuantSignalRules } from '@intafaced/contracts';

export interface LiveCheckVersion {
  readonly blocks: ReadonlyArray<{ readonly side: 'buy' | 'sell'; readonly symbol: string; readonly qty: string }>;
  readonly modules: QuantSignalRules | null;
}

export interface LiveCheckReading {
  readonly plan: 'blocks' | 'signal';
  readonly orderTypes: QuantLiveOrderType[];
  readonly compiles: boolean;
}

const set = (raw: string | undefined) => (raw ?? '').trim();

export function liveCheck(version: LiveCheckVersion): LiveCheckReading {
  const orderTypes: QuantLiveOrderType[] = [];
  const rules = version.modules;
  if (rules) {
    orderTypes.push({
      source: 'signal_entry',
      block: null,
      type: 'market',
      percent: null,
      supported: false,
      code: 'quant.live_plan_unsupported',
    });
    const stop = set(rules.exit.stopLossPercent);
    if (stop) {
      orderTypes.push({
        source: 'stop_loss',
        block: null,
        type: 'stop',
        percent: stop,
        supported: false,
        code: 'trade.order_type_unsupported',
      });
    }
    const take = set(rules.exit.takeProfitPercent);
    if (take) {
      orderTypes.push({
        source: 'take_profit',
        block: null,
        type: 'take_profit',
        percent: take,
        supported: false,
        code: 'trade.order_type_unsupported',
      });
    }
  } else {
    version.blocks.forEach((_, i) => {
      orderTypes.push({ source: 'block', block: i + 1, type: 'market', percent: null, supported: true, code: null });
    });
  }
  const compiles = orderTypes.length > 0 && orderTypes.every((row) => row.supported);
  return { plan: rules ? 'signal' : 'blocks', orderTypes, compiles };
}
