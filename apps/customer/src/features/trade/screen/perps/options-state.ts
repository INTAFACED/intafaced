import { useState } from 'react';
import { localeDate } from '@intafaced/i18n/display';
import { optionsCopy } from '../options/copy';
import { BLANK_ENTRY, type Side } from '../options/model';
import type { ListedMarket, OptionQuote } from '../rooms/api';
import { fmtAmount } from '../rooms/ui';

/**
 * What the desk's Options panels share, held by the frame (PerpsFrame.tsx): the contract picked, whether the chart panel
 * draws it or its underlying (the redesign's Option ⇕ picker, S02), whether its ticket is open and what is typed for it. The panels themselves (DeskOptions.tsx, OptionTicket.tsx, ContractChart.tsx) load when
 * one is first drawn.
 */
export function useDeskOptions() {
  const [contract, setContract] = useState<string | null>(null);
  const [charted, setCharted] = useState<Charted>('underlying');
  const [ticket, setTicket] = useState(false);
  const entry = useState(BLANK_ENTRY);
  return { contract, setContract, charted, setCharted, ticket, setTicket, entry };
}
export type DeskOptions = ReturnType<typeof useDeskOptions>;

/** What the Options layout's chart panel draws: the contract picked in the chain, or the market it is written on. */
export type Charted = 'option' | 'underlying';

/** Whether the Options layout's chart panel draws the contract picked: one is picked, and the person has not turned back. */
export const drawsContract = (options: DeskOptions) => options.contract !== null && options.charted === 'option';

/**
 * Opens the ticket on `symbol` for `side`: another contract, or another side, starts on one contract (or the size typed)
 * at its quote's price for that side, the ask to buy and the bid to sell; the same contract and side keep what was typed.
 */
export function openTicket(options: DeskOptions, symbol: string, side: Side, quote: OptionQuote | undefined) {
  const [held, setEntry] = options.entry;
  if (symbol !== options.contract || side !== held.side)
    setEntry({ side, size: held.size === '' ? '1' : held.size, price: (side === 'buy' ? quote?.ask : quote?.bid) ?? '' });
  options.setContract(symbol);
  options.setCharted('option');
  options.setTicket(true);
}

/** The contract as a person says it: "BTC 25 Dec 60,000 call". */
export function useContractName() {
  const { t } = optionsCopy.useCopy();
  return (market: ListedMarket) => {
    if (!market.strike || !market.expiryDatetime || !market.optionType) return market.symbol;
    const day = localeDate(new Date(market.expiryDatetime), { day: 'numeric', month: 'short', timeZone: 'UTC' });
    return `${market.base} ${day} ${fmtAmount(market.strike)} ${market.optionType === 'call' ? t('Call') : t('Put')}`;
  };
}
