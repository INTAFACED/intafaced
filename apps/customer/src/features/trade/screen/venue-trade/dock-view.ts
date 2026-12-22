import { useVenueTickers } from '../../../../data';
import { dec, str, times } from '../../../../data/decimal';
import { PAR_ASSETS } from '../../../../data/derive';
import { marketCoin } from '../../../../data/market-name';
import { exposure, useWorkspace, type TicketView } from '../../../../shared/trace';
import { useStanding } from '../../../money';
import { APP_CHAIN_ID, networkLabel } from '../../../protocol';
import type { VenueUp } from '../../venue-api';
import type { ConvertPair } from '../../venue-convert-api';
import { useVenueAccount } from '../../venue/VenueKit';
import { PAY } from './math';

export function useDockView(owner: string, asset: string, pairs: readonly ConvertPair[], status: VenueUp): TicketView {
  const account = useVenueAccount(owner, { positions: true });
  const chainId = status.chainId ?? APP_CHAIN_ID;
  const read = useStanding(
    owner,
    chainId,
    { network: networkLabel(chainId).name, venue: status.venue.displayName, venueTest: status.test, deposit: status.deposit ?? null },
    'USD',
  );
  const standing = read.standing;
  const partial = standing.reading || standing.unread.length > 0 || standing.parts.some((part) => part.missing.length > 0);
  const rows = partial || read.pricesFailed ? null : (standing.valuation?.rows ?? null);
  const tickers = useVenueTickers();
  const { work, remember } = useWorkspace(`trade:${owner}`);
  const symbol = pairs.find((p) => p.base === asset && p.quote === PAY)?.symbol;
  const ticker = symbol && tickers.status === 'ready' ? tickers.data.value[symbol] : undefined;
  const mark = PAR_ASSETS.has(asset) ? '1' : (ticker?.last ?? null);
  const balances = account.balances.data?.value ?? null;
  const units = balances ? (balances.find((b) => b.asset === asset)?.total ?? '0') : null;
  const held = dec(units),
    price = dec(mark);
  const spot = held === null || price === null ? null : str(times(held, price));
  const open = account.positions.data?.value ?? null;
  const positions = open ? open.filter((p) => marketCoin(p.symbol) === asset) : null;
  return {
    asset,
    work,
    remember,
    net: exposure(spot, positions).net,
    mark,
    spot,
    total: rows ? standing.totalUsd : null,
    cashMark: rows?.find((row) => row.asset === PAY)?.priceUsd ?? null,
    units,
  };
}
