import { useState } from 'react';
import { localeDate } from '@intafaced/i18n/display';
import { optionsCopy } from '../options/copy';
import { BLANK_ENTRY, type Side } from '../options/model';
import type { ListedMarket, OptionQuote } from '../rooms/api';
import { fmtAmount } from '../rooms/ui';

export function useDeskOptions() {
  const [contract, setContract] = useState<string | null>(null);
  const [charted, setCharted] = useState<Charted>('underlying');
  const [ticket, setTicket] = useState(false);
  const entry = useState(BLANK_ENTRY);
  return { contract, setContract, charted, setCharted, ticket, setTicket, entry };
}
export type DeskOptions = ReturnType<typeof useDeskOptions>;

export type Charted = 'option' | 'underlying';

export const drawsContract = (options: DeskOptions) => options.contract !== null && options.charted === 'option';

export function openTicket(options: DeskOptions, symbol: string, side: Side, quote: OptionQuote | undefined) {
  const [held, setEntry] = options.entry;
  if (symbol !== options.contract || side !== held.side)
    setEntry({ side, size: held.size === '' ? '1' : held.size, price: (side === 'buy' ? quote?.ask : quote?.bid) ?? '' });
  options.setContract(symbol);
  options.setCharted('option');
  options.setTicket(true);
}

export function useContractName() {
  const { t } = optionsCopy.useCopy();
  return (market: ListedMarket) => {
    if (!market.strike || !market.expiryDatetime || !market.optionType) return market.symbol;
    const day = localeDate(new Date(market.expiryDatetime), { day: 'numeric', month: 'short', timeZone: 'UTC' });
    return `${market.base} ${day} ${fmtAmount(market.strike)} ${market.optionType === 'call' ? t('Call') : t('Put')}`;
  };
}
