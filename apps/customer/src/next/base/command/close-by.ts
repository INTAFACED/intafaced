/**
 * What stands nearest to words nothing else answers, so that nobody meets an empty list. Each row says what it is and opens it, or writes a line to go on
 * with. Nothing of it sends, closes or cancels anything, and no amount stands in it that wasn't typed.
 */
import { deeds } from './deeds.ts';
import { marketRow, marketsOf, placeRow, steps, type Group, type Row, type Seen } from './rows.ts';
import { plain } from './plain.ts';
import { lacking } from './over-time.ts';
import { placesNamed } from './room-names.ts';
import { soundsLikeQuestion } from './shared-words.ts';
import { manualNamed } from '../manual.ts';

/** Words traders use for the same thing. A word finds everything its line finds. */
const SAME = `
book orderbook dom level2 l2 bids asks depth liquidity
tape prints trades sales flow cvd delta orderflow
chart graph candles candle timeframe tradingview plot screen split layout
indicator indicators study studies ema sma ma rsi macd bollinger vwap oscillator overlay chart
scanner screener scan filter movers gainers losers hot trending momentum pump pumping oversold overbought funding volume breakout
watchlist favorites favourites favs star list
position positions trade open exposure bag bags
stop sl stoploss protect protection exit exits auto
target tp profit takeprofit
risk danger hurt safe liquidation liq liquidated margin leverage
size sizing calculator calc calculate much position
alert alerts alarm notify notification notifications ping remind push phone telegram sms email
history journal calendar past closed results result performance stats statistics pnl win winrate rate winners average expectancy factor drawdown sharpe
fees fee cost costs commission slippage spread
withdraw withdrawal cashout payout bank send transfer pay rent bill bills salary card
deposit fund topup add wallet money cash
tax taxes export csv download file statement report
layout desk desks workspace panel panels widget widgets arrange window monitor screen template save
shortcut shortcuts hotkey hotkeys keyboard keys key
settings setting preferences options theme dark light mode font text zoom bigger smaller
hide show cover privacy private blur amounts
bot bots agent agents automate automation auto strategy grid ai idea ideas lab backtest
sleep away leave leaving night bed walk holiday vacation afk
replay rewind practice simulator demo paper
security password 2fa passkey login device devices account profile
help support how what guide learn tutorial tour
`
  .trim()
  .split('\n')
  .map((line) => new Set(line.split(' ')));
/** A word of trading or of this product, and so nobody's name. */
export const isOurs = (w: string): boolean => SAME.some((line) => line.has(w));
const EMPTY = new Set(
  'a an the my me i you your of in on at to for from with and or is it be do can could would will want need please show open give get go see find put set make let now today all this that some any btc add save reset use turn'.split(
    ' ',
  ),
);
/** What can always be said, by what somebody would call it. `{coin}` is the market in front. */
const LINES: readonly (readonly [line: string, note: string, words: string])[] = [
  ['long {coin} risk $100 stop 2%', 'Works out the size for that risk', 'size sizing calculator calc risk position how much big lot'],
  ['long {coin} ', 'A whole trade in one line', 'long buy bid enter entry order market limit dip'],
  ['short {coin} ', 'A whole trade in one line', 'short sell fade enter entry order hedge'],
  ['stop on everything 5%', 'A stop for every open trade', 'stop stops protect protection sl all every tighten'],
  ['alert {coin} ', 'Set a price alert', 'alert alarm notify ping remind price reaches touches tell me at a price'],
  ['what if everything falls 10%', 'What it would do to your account', 'what if crash dump falls drop scenario stress worst black swan'],
  ['scale into {coin} 3 orders', 'Several limit orders over a range', 'scale ladder dca layer spread several orders split average in'],
  ['fees this month', 'What you paid', 'fees fee cost costs commission paid'],
  ['12% of 8500', 'Works out any sum', 'calculator calc calculate percent sum math'],
];
/** Rows that take something away or let go of an account. They never stand here for words that only sound like them. */
const TAKES = /^(?:step:(?:close all|cancel all|undo|again|none)|place:(?:sign-out)|do:(?:out|again|clear|forget|freeze|close))/;

/** Two words that mean one thing together, and something else each on its own: "win rate" is no "rate of change". */
const TOGETHER: readonly (readonly [RegExp, string])[] = [
  [
    /\b(?:win ?rate|average (?:win|loss|winner|loser|trade)|avg (?:win|loss|trade)|profit factor|expectancy|sharpe|drawdown|(?:trad(?:e|ing) )?journal|risk reward)\b/g,
    'results activity history',
  ],
  [/\bmy (?:phone|mobile)\b|\b(?:push|telegram|sms)\b/g, 'notifications notices alert'],
  [/\b(?:font|text|letter|writing) ?(?:size)?\b/g, 'bigger letters'],
  [/\brent\b/g, 'pay bill send'],
  [/\b(?:light|dark|night) (?:mode|theme)\b|\bthemes?\b/g, 'colours settings bigger'],
  [/\b(?:log|linear|logarithmic) scale\b|\b(?:draw )?(?:an? )?trend ?lines?\b|\b(?:\d{1,2}[mhdw]|[1-9] charts?)\b/g, 'chart'],
];
function wordsIn(text: string): string[] {
  const said = plain(TOGETHER.reduce((t, [is, means]) => t.replace(is, means), text.toLowerCase()))
      .split(' ')
      .filter(Boolean),
    meant = said.filter((w) => !EMPTY.has(w) && !/^\d/.test(w));
  return meant.length ? meant : said.filter((w) => !/^\d/.test(w));
}
/** How near a thing is: its own name counts most, then its other words, then words for the same. */
function near(asked: readonly string[], title: string, also: string): number {
  const own = plain(title).split(' '),
    other = plain(also).split(' ');
  let sum = 0;
  for (const w of asked) {
    const like =
        w.length > 3
          ? SAME.filter((line) => line.has(w) || (w.endsWith('s') && line.has(w.slice(0, -1))))
          : SAME.filter((line) => line.has(w)),
      is = (x: string): boolean => x === w || (w.length > 3 && x.length > 3 && (x.startsWith(w) || w.startsWith(x)));
    if (own.some(is)) sum += 6;
    else if (other.some(is)) sum += 4;
    else if (own.some((x) => like.some((line) => line.has(x)))) sum += 3;
    else if (other.some((x) => like.some((line) => line.has(x)))) sum += 1;
  }
  return sum;
}

const MOST = 5;
export function closeBy(s: Seen, typed: string): Group[] {
  const names = marketsOf(s.plug),
    here = s.here ? names.by.get(s.here) : undefined,
    missing = lacking(s, typed),
    /** Who asks something wants to know it. No trade is offered as an answer. */
    elsewhere = missing ? null : (s.host.elsewhere?.(typed) ?? null),
    question = !missing && !elsewhere && soundsLikeQuestion(typed.trim().toLowerCase()),
    /** A coin that was named stays the coin of the lines below. */
    named = plain(typed)
      .split(' ')
      // There is a coin called ME, and one called ALL.
      .filter((w) => !EMPTY.has(w))
      .flatMap((w) => names.calls.get(w) ?? [])
      .find((m) => m.kind === 'perp'),
    /** The coin whose chart was asked for. Bitcoin counts here, though it is the coin of the lines anyway. */
    drawn =
      named ??
      plain(typed)
        .split(' ')
        .flatMap((w) => (w === 'btc' ? (names.calls.get(w) ?? []) : []))
        .find((m) => m.kind === 'perp'),
    coin = (named?.base ?? (here?.kind === 'perp' ? here.base : 'btc')).toLowerCase(),
    asked = wordsIn(missing ? missing.like : elsewhere ? 'markets chart' : typed),
    trades = s.plug.mode !== 'watching',
    line = (text: string, note: string): Row => ({
      id: `more:${text}`,
      title: text.trim(),
      note,
      word: null,
      thing: { is: 'more', line: text },
      means: `more:${text}`,
      off: null,
    }),
    /** While they look at somebody else's account no order can be written there. */
    may = (text: string): boolean => (trades && !question) || !/^(?:long|short|stop|alert|scale)\b/.test(text),
    found: { row: Row; score: number }[] = [],
    /** What a name from elsewhere leads to here: "metamask", "debit card". */
    called = missing || elsewhere ? [] : placesNamed(typed),
    leads: Row[] = [];
  const add = (row: Row, score: number): void => {
    if (called.includes(row.id) && !row.off && !TAKES.test(row.id) && !leads.some((r) => r.id === row.id)) leads.push(row);
    if (score > 0 && !row.off && !TAKES.test(row.id) && !found.some((x) => x.row.id === row.id)) found.push({ row, score });
  };
  for (const [text, note, words] of LINES) if (may(text)) add(line(text.replace('{coin}', coin), note), near(asked, '', words));
  for (const p of s.places())
    if (!p.exactScan) {
      const score = near(asked, p.title, `${p.also ?? ''} ${(p.called ?? []).join(' ')}`);
      // A page that explains stands under everything that can be done, and the one with these very words above the other pages.
      add(placeRow(s, p), p.kind === 'manual' ? Math.min(score, manualNamed(p.id, typed) ? 0.5 : 0.4) : score);
    }
  for (const x of steps(s)) add(x.row, near(asked, x.row.title, x.also));
  for (const x of deeds(s, names)) if (!x.about) add(x.row, near(asked, x.row.title, x.names.words.join(' ')));
  leads.sort((a, b) => called.indexOf(a.id) - called.indexOf(b.id));
  const first = [
      ...(missing?.lines ?? []).filter(may).map((text) => line(text.replace('{coin}', coin), 'Closest to it')),
      ...(elsewhere && drawn ? [marketRow(s, drawn, names.by)] : []),
      ...leads,
    ],
    best = found.sort((a, b) => b.score - a.score || a.row.title.length - b.row.title.length).map((x) => x.row),
    /** Nothing of it is known at all: where most things begin. */
    start = (['long {coin} ', 'alert {coin} '] as const)
      .filter(may)
      .map((text) => line(text.replace('{coin}', coin), LINES.find(([l]) => l === text)![1]));
  const room = ['place:scanner', 'place:add-scanner', 'place:markets', 'place:keys'].flatMap((id) => {
    const p = s.places().find((x) => `place:${x.id}` === id);
    return p ? [placeRow(s, p)] : [];
  });
  const rows = [...first, ...best.filter((r) => !first.some((x) => x.id === r.id))].slice(0, MOST),
    all = rows.length ? rows : [...start, ...room].slice(0, MOST);
  return all.length
    ? [
        {
          title: missing
            ? missing.title
            : elsewhere
              ? elsewhere
              : question
                ? 'I can’t answer that yet. Closest to it'
                : rows.length
                  ? 'Closest to that'
                  : 'I don’t know that yet. You can',
          says: true,
          rows: all,
        },
      ]
    : [];
}
