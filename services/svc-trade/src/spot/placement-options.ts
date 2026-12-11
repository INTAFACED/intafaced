import { TradeError } from './types.js';

export interface PlacementOptions {
  readonly stpMode?: string;
  readonly tag?: string;
  readonly feeCurrency?: string;
  readonly requestDeadline?: string;
  readonly triggerBy?: string;
  readonly timeInForce?: string;
  readonly expireAt?: string;
}

const ENGINE_STP_MODE = 'cancel_maker';

export function isEngineStpMode(value: unknown): boolean {
  return value === ENGINE_STP_MODE;
}

export function refuseUnsupportedPlacementOptions(options: PlacementOptions, now: Date, replay = false): void {
  if (!replay && hasSpentExpiry(options, now)) {
    throw new TradeError('the order expiry is not in the future; nothing was placed', 'trade.invalid_expiry');
  }
  if (!replay && options.requestDeadline !== undefined && Date.parse(options.requestDeadline) <= now.getTime()) {
    throw new TradeError('the request deadline has passed; nothing was placed', 'trade.request_expired');
  }
  if (options.stpMode !== undefined && !isEngineStpMode(options.stpMode)) {
    throw new TradeError(
      `self-trade mode ${options.stpMode} is not supported; the engine cancels the resting order`,
      'trade.stp_mode_unsupported',
    );
  }
  refuseUnsetTriggerSource(options);
}

export function hasSpentExpiry(options: Pick<PlacementOptions, 'timeInForce' | 'expireAt'>, now: Date): boolean {
  return (
    (options.timeInForce === 'GTD' || options.timeInForce === 'GTT') &&
    options.expireAt !== undefined &&
    Date.parse(options.expireAt) <= now.getTime()
  );
}

function refuseUnsetTriggerSource(options: Pick<PlacementOptions, 'triggerBy'>): void {
  if (options.triggerBy !== undefined && options.triggerBy !== 'last') {
    throw new TradeError(
      `a stop is released by the last trade only; ${options.triggerBy} has no published source`,
      'trade.trigger_source_unset',
    );
  }
}

export function refuseOptionsOnReplacement(options: PlacementOptions): void {
  if (
    options.requestDeadline !== undefined ||
    options.stpMode !== undefined ||
    options.tag !== undefined ||
    options.feeCurrency !== undefined
  ) {
    throw new TradeError(
      'a replacement does not take a request deadline, a self-trade mode, a tag or a fee currency',
      'trade.order_type_unsupported',
    );
  }
  refuseUnsetTriggerSource(options);
}
