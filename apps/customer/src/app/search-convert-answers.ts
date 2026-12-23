import { num } from '../data/figures';
import { marketCoin } from '../data/market-name';
import type { Answer, AnswerWorld } from './search-answers';
import { convert, readable, type ConvertAsk, type ConvertUnit } from './search-convert';

const figure = (amount: string, unit: ConvertUnit) =>
  `${unit.is === 'dollars' ? num.exactPrice(readable(amount)) : num.exact(readable(amount))} ${unit.name}`;

/** What an amount is worth, and the price it was worked out with. Choosing it copies the figure, nothing else. */
export function converts({ sum, coin, unread }: ConvertAsk, { t, pricesOf = () => [], now = Infinity }: AnswerWorld): Answer {
  const none = (note: string): Answer => ({ rows: [], note, choose: false });
  if (!sum) return none(t(coin === null ? 'No such coin' : 'Number not read', { words: unread.join(' ') }));
  const done = convert(sum, pricesOf, now);
  if (done.is === 'out of range') return none(t('Worth out of range'));
  if (done.is !== 'answer') {
    const name = pricesOf(done.coin)[0]?.coinName ?? done.coin;
    if (done.is === 'reading') return { ...none(t('Worth reads', { coin: name })), reads: true };
    return none(t(done.is === 'old price' ? 'Worth old price' : 'Worth no price', { coin: name }));
  }
  const worth = figure(done.amount, sum.to);
  return {
    rows: [
      {
        key: 'worth',
        label: `${num.exact(sum.amount)} ${sum.from.name} ≈ ${worth}`,
        hint: done.at
          .map(({ coin, last, quote, name }) => t('Worth at', { coin: marketCoin(coin), price: num.priceIn(last, quote), market: name }))
          .join(' · '),
        tag: t('Copy'),
        icon: 'swap',
        act: { do: 'copy', text: worth },
        whole: true,
      },
    ],
    note: null,
    choose: false,
  };
}
