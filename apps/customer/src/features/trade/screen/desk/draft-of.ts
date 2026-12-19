import type { Draft } from '../../trade-api';
import type { DeskMarket } from './market';
import { hasExits, serviceType, type Checked, type OrderType, type Side } from './order-math';
import { tifFields, type Tif } from './tif';

export function draftOf(args: {
  market: Pick<DeskMarket, 'symbol'>;
  side: Side;
  type: OrderType;
  tif: Tif;
  expireAt?: string | null;
  tag?: string | null;
  feeCurrency?: string | null;
  checked: Extract<Checked, { ok: true }>;
  clientOrderId: string;
  lead?: boolean;
}): Draft {
  const { market, side, type, tif, expireAt, tag, feeCurrency, checked, clientOrderId, lead } = args;
  const sent = serviceType(type, checked.price ?? '');
  const sentTif: Tif = type === 'bracket' && sent === 'market' ? (tif === 'FOK' ? 'FOK' : 'GTC') : tif;
  return {
    symbol: market.symbol,
    side,
    type: sent,
    amount: checked.amount,
    ...(checked.exit?.stopLossLimit && type === 'oco'
      ? { price: checked.exit.stopLossLimit }
      : checked.price
        ? { price: checked.price }
        : {}),
    ...(checked.stopPrice ? { stopPrice: checked.stopPrice } : {}),
    ...tifFields(sentTif, expireAt ?? undefined),
    ...(checked.exit && hasExits(type) ? { exit: { kind: type as 'oco' | 'bracket', ...checked.exit } } : {}),
    ...(checked.close && type === 'oto' ? { close: checked.close } : {}),
    stpMode: 'cancel_maker',
    ...(tag ? { tag } : {}),
    ...(feeCurrency ? { feeCurrency } : {}),
    ...(lead === undefined ? {} : { lead }),
    clientOrderId,
  };
}
