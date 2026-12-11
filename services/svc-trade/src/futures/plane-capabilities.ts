import { parseCustodyLayer, type CustodyLayerState } from '@intafaced/ledger-client';
export const FUTURES_DISABLED = 'trade.futures_disabled' as const;
const SPOT_DISABLED = 'trade.spot_disabled' as const;

export interface PlaneState {
  readonly enabled: boolean;
  readonly reason?: typeof FUTURES_DISABLED | typeof SPOT_DISABLED;
}

export interface TradePlanes {
  readonly spot: PlaneState;
  readonly futures: PlaneState;
}

function futuresFlagOn(raw: string | boolean | undefined): boolean {
  if (typeof raw === 'boolean') return raw;
  if (raw == null) return false;
  return ['1', 'true', 'on', 'yes'].includes(raw.trim().toLowerCase());
}

function spotFlagOn(raw: string | boolean | undefined, custody: CustodyLayerState): boolean {
  if (typeof raw === 'boolean') return raw;
  if (raw == null) return custody === 'on';
  if (raw.trim() === '') return true;
  return !['0', 'false', 'off', 'no'].includes(raw.trim().toLowerCase());
}

export function readTradePlanes(env: NodeJS.ProcessEnv = process.env): TradePlanes {
  const futuresOn = futuresFlagOn(env.TRADE_FUTURES_ENABLED);
  const spotOn = spotFlagOn(env.TRADE_SPOT_ENABLED, parseCustodyLayer(env.LEDGER_CUSTODY_LAYER));
  return {
    spot: spotOn ? { enabled: true } : { enabled: false, reason: SPOT_DISABLED },
    futures: futuresOn ? { enabled: true } : { enabled: false, reason: FUTURES_DISABLED },
  };
}
