import { useVenueTickers } from '../../../../data';
import { PAR_ASSETS } from '../../../../data/derive';
import { marketCoin } from '../../../../data/market-name';
import { exposure, useWorkspace, type TicketView } from '../../../../shared/trace';
import { useStanding } from '../../../money';
import { APP_CHAIN_ID, networkLabel } from '../../../protocol';
import type { VenueUp } from '../../venue-api';
import type { ConvertPair } from '../../venue-convert-api';
import { useVenueAccount } from '../../venue/VenueKit';
import { PAY } from './math';

export function useDockView(owner: string, status: VenueUp, asset: string, pairs: readonly ConvertPair[]): TicketView {
  const chainId = status.chainId ?? APP_CHAIN_ID;
  const read = useStanding(
    owner,
    chainId,
    { network: networkLabel(chainId).name, venue: status.venue.displayName, venueTest: status.test, deposit: status.deposit ?? null },
    'USD',
  );
  const account = useVenueAccount(owner, { positions: true });
  const tickers = useVenueTickers();
  const { work, remember } = useWorkspace(`trade:${owner}`);
  const standing = read.standing;
  const partial = standing.reading || standing.unread.length > 0 || standing.parts.some((part) => part.missing.length > 0);
  const rows = partial || read.pricesFailed ? null : (standing.valuation?.rows ?? null);
  const row = rows ? (rows.find((r) => r.asset === asset) ?? { amount: '0', usdValue: '0', priceUsd: null }) : null;
  const symbol = pairs.find((p) => p.base === asset && p.quote === PAY)?.symbol;
  const ticker = symbol && tickers.status === 'ready' ? tickers.data.value[symbol] : undefined;
  const held = account.positions.data?.value ?? null;
  const positions = held ? held.filter((p) => marketCoin(p.symbol) === asset) : null;
  const spot = row?.usdValue ?? null;
  return {
    asset,
    work,
    remember,
    net: exposure(spot, positions).net,
    mark: PAR_ASSETS.has(asset) ? '1' : (row?.priceUsd ?? ticker?.last ?? null),
    spot,
    total: rows ? standing.totalUsd : null,
    cashMark: rows?.find((r) => r.asset === PAY)?.priceUsd ?? null,
    units: row?.amount ?? null,
  };
}
