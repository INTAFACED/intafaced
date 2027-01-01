/** What the trades lose together at their stops: the desk, "How much can I lose" and "Am I safe?" say one amount, to the cent. */
import { expect, it } from 'vitest';
import { stopsPicture } from '../../../base/command/account-picture.ts';
import { answerQuestion, questionOf, sentence, type QuestionFacts } from '../../../base/command/questions.ts';
import { ratesEach } from '../../../base/aside.ts';
import { usd } from '../../../base/cents.ts';
import { abs } from '../../../base/dec.ts';
import { still } from '../../../base/still.ts';
import type { Account, Danger, Dec, Exit, Live, Market, Plug, Position } from '../../../plug.ts';
import type { Walk } from '../../../plug/waits.ts';
import type { MarketsPart } from '../../../plug/markets.ts';
import { toldOf } from '../../glass/stage-told.ts';
import { rowOf, sumsOf } from './portfolio-risk-sums.ts';

const partial = <T>(one: Partial<T>): T => one as T,
  known = <T>(value: T): Live<T> => still({ is: 'known', value, at: Date.now() }),
  trade = (market: string, more: Partial<Position> = {}): Position =>
    partial<Position>({
      market,
      side: 'long',
      size: '1',
      mark: '100',
      entry: '100',
      value: '100',
      profit: '0',
      room: null,
      guardsRead: 'known',
      target: null,
      stop: partial<Exit>({ orderId: market, trigger: '90', result: null, open: null }),
      ...more,
    }),
  hit = (market: string, cost: Dec): Danger => partial<Danger>({ kind: 'stop', market, cost, words: '' });

function everywhere(positions: readonly Position[], dangers: readonly Danger[], account: Account): Record<string, string | null> {
  const facts: QuestionFacts = {
      now: 1,
      equity: account.equity,
      positions,
      dangers,
      orders: [],
      owns: [],
      rates: ratesEach(account, positions),
      walk: partial<Walk>({ is: 'go', covered: true }),
    },
    plug = partial<Plug>({
      positions: known(positions),
      dangers: known(dangers),
      account: known(account),
      holdings: known([]),
      orders: known([]),
      markets: known(positions.map((p) => partial<Market>({ id: p.market, base: p.market.replace(/-PERP$|^.*:/, ''), kind: 'perp' }))),
      daily: partial<MarketsPart>({ find: () => [] }),
    }),
    figure = (text: string | undefined): string | null => /\$[\d,.]*\d/.exec(text ?? '')?.[0] ?? null,
    told = (x: Dec | null | undefined): string | null => (x == null ? null : usd(abs(x)));
  return {
    desk: told(
      sumsOf(
        positions.map((p) => rowOf(p, { is: 'known', value: dangers, at: 0 }, account)),
        account,
      ).atStops.ahead,
    ),
    'how much can I lose': figure(toldOf(plug, 'how much can i lose')?.title),
    'am I safe': figure(sentence(answerQuestion(questionOf('Am I safe?')!, facts))),
    'its picture': told(stopsPicture(facts, { market: null, stake: null, leads: false }, 'said')?.change),
  };
}
const all = (amount: string): Record<string, string> => ({
  desk: amount,
  'how much can I lose': amount,
  'am I safe': amount,
  'its picture': amount,
});

// Catches: a second sum. The desk and "how much can I lose" said $211.93, "Am I safe?" $212 and the picture under it $211.92.
it('says one loss for every trade at its stop, in every place that is asked', () => {
  const account = partial<Account>({ equity: '5000' });
  expect(everywhere([trade('BTC-PERP'), trade('ETH-PERP')], [hit('BTC-PERP', '151.911'), hit('ETH-PERP', '60.001')], account)).toEqual(
    all('$211.93'),
  );
});
// Catches: 100 USDH added to 100 USDC as if both were dollars, which only the desk did right.
it('counts a trade in another dollar at what that dollar is worth', () => {
  const account = partial<Account>({
    equity: '5000',
    together: partial<NonNullable<Account['together']>>({
      equity: '5000',
      lists: [partial({ list: '', rate: '1' }), partial({ list: 'felix', rate: '0.9' })] as unknown as NonNullable<
        Account['together']
      >['lists'],
    }),
  });
  expect(
    everywhere([trade('BTC-PERP'), trade('felix:GOLD', { dollar: 'USDH' })], [hit('BTC-PERP', '100'), hit('felix:GOLD', '100')], account),
  ).toEqual(all('$190.00'));
});
