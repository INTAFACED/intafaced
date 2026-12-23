import { displayAmount } from '../../../../shared/money';
import { dec } from '../../../../data/decimal';
import { deskName } from '../../venue/desk-name';
import type { VenueMarket } from '../../venue-api';
import { useAccountSummary } from '../perps/account-summary';
import { useDeskView } from './desk-view';
import { exitLinesCopy } from './exit-lines-copy';
import type { StartTrade } from './PointedTrade';
import { riskedIn, riskShare, useRiskAmount } from './risk-amount';
import { typedOrder, type HandTyped } from './ticket-draft';
import { exitWrongSide } from './venue-protect-logic';

export interface StartAnswer {
  readonly words: string;
  /** Null when the order that was typed takes no stop at this price: the words say why, and a press does nothing. */
  readonly act: (() => void) | null;
}

const readable = (text: string) => (dec(text) === null ? text : displayAmount(text));

/**
 * What a press at a price asks of the order ticket: a new trade that is wrong there, or, when a person typed an order, its stop.
 * `side` is what the price stands for with nothing typed.
 */
export function useStartAt(owner: string, place: string, market: VenueMarket, start: StartTrade | null) {
  const { t } = exitLinesCopy.useCopy();
  const { hideBalances } = useDeskView();
  const [risk] = useRiskAmount();
  const worth = useAccountSummary(riskShare(risk) === null ? null : owner);
  const risked = riskedIn(risk, worth.data?.value ?? null, market.quoteAsset);
  const asset = market.quoteAsset;
  const amount = risked.ok ? displayAmount(risked.amount) : null;
  const risks =
    amount === null || (risked.ok && risked.share !== null && hideBalances)
      ? risk
      : t(risked.ok && risked.share !== null ? 'Risk share' : 'Risk money', { share: risk, amount, asset });

  const order = ({ side, price, size }: HandTyped) =>
    t(size ? (price ? 'Typed of at' : 'Typed of') : price ? 'Typed at' : 'Typed', {
      side: t(`typed_${side}`),
      size: size
        ? `${readable(size.text)}${size.in === 'share' ? '%' : ` ${size.in === 'base' ? deskName(market.baseAsset) : asset}`}`
        : '',
      at: price ? readable(price) : '',
    });

  return (does: 'new' | 'add', side: 'buy' | 'sell', price: string, mark: string): StartAnswer | null => {
    if (!start) return null;
    const said = { price: displayAmount(price), risk: risks };
    const mine = typedOrder(owner, place, market.symbol);
    const act = () => start(mine?.side ?? side, { risk, stop: price });
    if (!mine) return { words: t(does === 'add' ? 'Point add' : side === 'buy' ? 'Point new long' : 'Point new short', said), act };
    const past = [mine.price, mark].find((at) => at !== null && exitWrongSide(mine.side, 'stop_loss', price, at));
    if (mine.noStop !== null) return { words: t(`Point typed ${mine.noStop}`), act: null };
    if (past) return { words: t(`Point typed ${mine.side}`, { at: displayAmount(past) }), act: null };
    const key = `Point typed ${does}${mine.size ? '' : ' risk'}` as const;
    return { words: t(key, { ...said, order: order(mine) }), act };
  };
}
