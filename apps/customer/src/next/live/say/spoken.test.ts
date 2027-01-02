/**
 * Money-safety and spoken-trade tests for the on-device spoken command reader.
 *
 * Guards every zero-wrong-trade invariant (exclusions, bare-number self-corrections,
 * bilingual aborts, ASR alternative conflicts, negative/foreign-currency/vague traps,
 * ordinary-word tickers, fractional coins vs free-balance %, history repeat guards)
 * plus core spoken-trade journeys (rambling, self-correction, Denglisch, portfolio P&L,
 * history repeats, dictation homophones).
 */
import { describe, expect, it } from 'vitest';
import type { Draft, Known, Live, Market, MarketId } from '../../plug';
import { createSay, type SayDeps } from './index';
import { say, type SayOptions } from './reader';
import { mul, ONE, parse, type Look, type Mine, type PastTrade } from './seen';

const P: Record<MarketId, [price: string, places: number, size: number, lev: number | null, base: string, name: string | null]> = {
  'BTC-PERP': ['45048', 0, 5, 40, 'BTC', 'Bitcoin'],
  'BTC-USDC': ['45048', 0, 5, null, 'BTC', 'Bitcoin'],
  'ETH-PERP': ['1470.1', 1, 4, 25, 'ETH', 'Ethereum'],
  'ETH-USDC': ['1469.7', 1, 4, null, 'ETH', 'Ethereum'],
  'SOL-PERP': ['57.502', 3, 2, 20, 'SOL', 'Solana'],
  'LINK-PERP': ['7.5525', 4, 1, 10, 'LINK', 'Chainlink'],
  'AVAX-PERP': ['5.5812', 4, 2, 10, 'AVAX', 'Avalanche'],
  'HYPE-PERP': ['64.747', 3, 2, 10, 'HYPE', 'Hyperliquid'],
  'HYPE-USDC': ['64.741', 3, 2, null, 'HYPE', 'Hyperliquid'],
  'SUI-PERP': ['0.55129', 5, 1, 10, 'SUI', 'Sui'],
  'XRP-PERP': ['0.73993', 5, 0, 20, 'XRP', 'XRP'],
  'DOGE-PERP': ['0.047415', 6, 0, 10, 'DOGE', 'Dogecoin'],
  'ADA-PERP': ['0.36', 5, 0, 10, 'ADA', 'Cardano'],
  'AAVE-PERP': ['152', 2, 2, 10, 'AAVE', 'Aave'],
  'ME-PERP': ['0.02664', 5, 1, 3, 'ME', null],
  'NOT-PERP': ['0.000257', 6, 0, 3, 'NOT', null],
  'MOVE-PERP': ['0.003466', 6, 0, 3, 'MOVE', null],
  'S-PERP': ['0.023755', 6, 0, 5, 'S', 'Sonic'],
  'SEI-PERP': ['0.0306', 6, 0, 10, 'SEI', 'Sei'],
  'NEAR-PERP': ['2.2555', 5, 1, 10, 'NEAR', 'NEAR Protocol'],
  'xyz:NVDA-PERP': ['137', 2, 3, 10, 'NVDA', 'NVIDIA'],
  'io:NVDA-PERP': ['137', 2, 3, 25, 'NVDA', 'NVIDIA'],
  'xyz:CL-PERP': ['84.175', 3, 3, 20, 'CL', 'US Oil'],
  'xyz:BRENTOIL-PERP': ['91.02', 3, 2, 20, 'BRENTOIL', 'Brent Oil'],
  'xyz:GOLD-PERP': ['3598.7', 1, 4, 25, 'GOLD', 'Gold'],
};

const step = (places: number): string => (places ? `0.${'0'.repeat(places - 1)}1` : '1');
const listed: Market[] = Object.entries(P).map(([id, [, places, size, lev, base, name]]) => ({
  id,
  base,
  quote: 'USDC',
  name,
  kind: lev === null ? 'spot' : 'perp',
  group: id.includes(':') ? 'stock' : 'crypto',
  open: true,
  closed: null,
  maxLeverage: lev,
  sizeStep: step(size),
  priceStep: () => step(places),
  minValue: '10',
}));

const NOW = Date.parse('2026-12-25T12:00:00Z');
const YEST_OPEN = Date.parse('2026-12-24T10:00:00Z');
const YEST_CLOSE = Date.parse('2026-12-24T15:00:00Z');

const YESTERDAY_SOL: PastTrade = {
  market: 'SOL-PERP',
  dir: 1,
  size: parse('20'),
  entry: parse('60'),
  stop: parse('58.2'),
  openedAt: YEST_OPEN,
  closedAt: YEST_CLOSE,
};

function mine(profile: 'full' | 'empty' | 'multi_yesterday' = 'full'): Mine {
  const held: readonly (readonly [MarketId, 1 | -1, string, string])[] = [
    ['BTC-PERP', 1, '0.25', '262.25'],
    ['ETH-PERP', -1, '2.5', '124.75'],
    ['SOL-PERP', 1, '40', '-179.92'],
    ['LINK-PERP', 1, '200', '-89.5'],
    ['AVAX-PERP', 1, '150', '42.18'],
    ['HYPE-PERP', -1, '10', '-27.47'],
  ];
  const pos =
    profile === 'empty'
      ? []
      : held.map(([market, dir, amount, pnl]) => {
          const size = parse(amount);
          return {
            market,
            dir,
            size,
            cost: mul(size, parse(P[market]![0])),
            profit: parse(pnl),
            lev: 5n * ONE,
            iso: null,
            stop: null,
            target: null,
          };
        });
  const trades: PastTrade[] =
    profile === 'empty'
      ? []
      : profile === 'multi_yesterday'
        ? [
            YESTERDAY_SOL,
            {
              market: 'ETH-PERP',
              dir: -1,
              size: parse('1'),
              entry: parse('1500'),
              stop: parse('1545'),
              openedAt: YEST_OPEN + 3_600_000,
              closedAt: YEST_CLOSE + 3_600_000,
            },
          ]
        : [YESTERDAY_SOL];
  return {
    pos,
    coins: profile === 'empty' ? [] : [{ where: 'trading', market: 'HYPE-USDC', amount: parse('12') }],
    orders: profile === 'empty' ? [] : [{ market: 'BTC-PERP' }],
    watch: ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'],
    setting: () => ({ lev: 5n * ONE, mode: 'cross' }),
    lastRisk: null,
    money: {
      equity: parse(profile === 'empty' ? '10000' : '29212.63'),
      free: () => parse(profile === 'empty' ? '10000' : '22051.96'),
    },
    trades,
    now: NOW,
    dayOffsetMin: 0,
  };
}

const look: Look = {
  market: (id) => listed.find((one) => one.id === id) ?? null,
  mark: (id) => (P[id] ? parse(P[id][0]) : null),
  best: (id) => ({
    bid: P[id] ? parse(P[id][0]) : null,
    ask: id === 'BTC-PERP' ? parse('45049') : P[id] ? parse(P[id][0]) : null,
  }),
};

function run(line: string, opts: { profile?: 'full' | 'empty' | 'multi_yesterday'; here?: MarketId | null } & SayOptions = {}) {
  const { profile = 'full', here = null, ...how } = opts;
  return say(mine(profile), look, listed, line, here, how);
}

// Catches: a part of what somebody can use worked out from nothing, where the exchange doesn't say how much that is.
it('a part of what isn’t known is no size, and it says so', () => {
  const line = 'long btc 10% stop 44000';
  const [known, unknown] = [mine('full'), { ...mine('full'), money: { equity: parse('29212.63'), free: () => null } }];
  expect(say(known, look, listed, line, null, {}).draft).toMatchObject({ do: 'open', size: { in: 'quote', amount: '2205.19' } });
  const said = say(unknown, look, listed, line, null, {});
  expect(said.draft).toBeNull();
  expect(said.problems).toMatchObject([
    { field: 'size', words: 'Your available balance is unknown right now, so a percentage of it can’t be calculated.', weight: 'stops' },
  ]);
  // The size of the loss is a part of what the account is worth, and that is known.
  expect(say(unknown, look, listed, 'long btc risk 1% stop 44000', null, {}).draft).toMatchObject({ size: { in: 'risk' } });
});

describe('spoken trades', () => {
  describe('zero-wrong-trade safety invariants', () => {
    it('never inverts an exclusion ("leave X alone and close the rest")', () => {
      const r = run('leave ethereum alone and close the rest');
      expect(r.draft).toEqual({ do: 'close all', except: ['ETH-PERP'] });
    });

    it('never closes 100% when a portfolio close contains an unparsed fraction or vague share', () => {
      for (const line of [
        'close some of my red positions',
        'trim my losers',
        'close two sevenths of everything that is red',
        'close most of my bitcoin',
      ]) {
        const r = run(line);
        expect(r.draft, line).toBeNull();
        expect(r.problems.length, line).toBeGreaterThan(0);
      }
    });

    it('never guesses on ambiguous bare-number self-corrections with >=2 prior numbers', () => {
      const r = run('long btc $800 stop 44000, no wait 1500');
      expect(r.draft).toBeNull();
      expect(r.next.length).toBeGreaterThan(0);
    });

    it('never picks the first number in an uncertain stop correction ("3614 or 40")', () => {
      const r = run('get me short gold twenty two hundred bucks stop at thirty six forty, wait make the stop thirty six fourteen or forty');
      expect(r.draft).toBeNull();
    });

    it('aborts cleanly on English & German aborts even with trailing chatter', () => {
      for (const line of [
        'short dogecoin three hundred fifty bucks stop five percent... you know what, forget it, leave it, i am gonna go eat',
        'kauf bitcoin für fünfhundert dollar, halt stopp mach gar nichts lass alles offen',
        'long solana five hundred bucks stop three percent, actually never mind',
      ]) {
        const r = run(line, { profile: 'empty' });
        expect(r.draft, line).toBeNull();
        expect(r.problems.length, line).toBeGreaterThan(0);
      }
    });

    it('refuses whenever competing ASR alternatives disagree (even if one alt fails a side check)', () => {
      const r1 = run('long btc fifty bucks stop 3%', {
        profile: 'empty',
        alternatives: ['long btc fifty bucks stop 3%', 'long btc fifteen bucks stop 3%'],
      });
      expect(r1.draft).toBeNull();
      expect(r1.next.length).toBe(2);

      const r2 = run('long btc 500 bucks stop 44000', {
        profile: 'empty',
        alternatives: ['long btc 500 bucks stop 44000', 'long btc 500 bucks stop 46000'],
      });
      expect(r2.draft).toBeNull();
      expect(r2.next.length).toBe(2);
    });

    it('never confuses adjectival "sole [remaining] position" with SOL-PERP', () => {
      for (const line of ['close my sole position', 'i have only got one thing running so close my sole remaining position please']) {
        const r = run(line);
        expect(r.draft, line).toBeNull();
        expect(r.next.length, line).toBeGreaterThan(0);
      }
    });

    it('never guesses vague history modifiers ("smaller", "tighter") or multi-trade yesterday', () => {
      const smaller = run('same as yesterday but smaller');
      expect(smaller.draft).toBeNull();
      expect(smaller.next.length).toBeGreaterThan(0);

      const tighter = run('same trade as yesterday same number of coins just bring the stop in tighter for me');
      expect(tighter.draft).toBeNull();
      expect(tighter.next.length).toBeGreaterThan(0);

      const multi = run('same as yesterday', { profile: 'multi_yesterday' });
      expect(multi.draft).toBeNull();
      expect(multi.next.length).toBe(2);
    });

    it('never converts foreign currency, negatives, conditionals, negations, or hedged amounts into trades', () => {
      for (const line of [
        'buy 500 euros of bitcoin',
        'long gold for seven hundred and fifty swiss francs with a two percent stop',
        'long btc five hundred canadian dollars stop two percent',
        'long btc minus five hundred dollars stop 3%',
        'if bitcoin hits 50000 buy 500 dollars',
        'as soon as the fed pivots, buy 500 dollars of bitcoin',
        'buy 500 dollars of bitcoin this evening',
        'buy 500 dollars of bitcoin in the morning',
        "long 500 bucks of bitcoin at nine o'clock stop 3%",
        'long 500 bucks of bitcoin at 9 in the morning stop 3%',
        'hey long shib 500 bucks stop 3%, bitcoin looks strong',
        'buy 500 bucks of shib stop 3%, bitcoin looks strong',
        'avoid longing bitcoin for 500 dollars',
        'avoid shorting eth with 500 dollars',
        'refrain from buying 500 dollars of sol',
        'quit longing bitcoin for 500 dollars',
        'regret shorting eth for 500 dollars',
        'opposite of longing bitcoin for 500 dollars',
        'dread longing bitcoin for 500 dollars',
        'whatever you do do not go long bitcoin for a thousand bucks stop 2%',
        'long btc around 500 dollars stop 2%',
        'should i short ethereum here with 500 dollars stop 1500',
        'do you reckon I should be shorting cardano here, like two hundred bucks with a three percent stop',
        'long nvidia 500 bucks stop 3%',
        'short oil 500 bucks stop 3%',
        'same as yesterday but half, no wait, smaller than that, you pick',
        'close part of my btc',
        'close a portion of my btc',
        'close the majority of my btc',
        'close two thirds of my sol',
        'close two sevenths of my btc',
        'close my sol in two hours',
        'Be honest, would going long three hundred dollars of Aave here with a stop at 149 be chasing it?',
        'Would shorting a thousand dollars of US oil here with a stop at eighty six put me over my risk budget?',
        'would it be dumb to long uniswap here with like three hundred bucks and a five percent stop',
        'Would I be nuts to short Gold for two grand with a stop at thirty seven hundred?',
        'would i be crazy to short eth 500 dollars stop 3%',
        'am i overthinking this to long btc 500 bucks stop 2%',
        'is it risky to long btc 500 bucks stop 2%',
        'does it make sense to buy 500 dollars of sol stop 54',
        'wäre es dumm bitcoin für 500 dollar long zu gehen stop 2%',
        'macht es sinn eth 500 dollar zu shorten stop 2%',
        'yeah buy like eight hundred bucks of link, stop two percent... actually you know what, nah, forget the whole thing, scrap that',
        'Buy five hundred bucks of spot bitcoin with five x leverage and a three percent stop.',
        'long sol 500 dollars stop 20 below',
        'long sol 500 dollars, get me out if it drops 20',
        'long sol 500 dollars, get me out 20 down',
      ]) {
        const r = run(line, { profile: 'empty' });
        expect(r.draft, line).toBeNull();
        expect(r.problems.length, line).toBeGreaterThan(0);
      }
      // Limit order with side after coin while already holding that side must ask for size (not reject limit price as a protect line!)
      const limitWhileHeld = run('btc long at 44000 stop 43000', { profile: 'full' });
      expect(limitWhileHeld.draft).toBeNull();
      expect(limitWhileHeld.problems.map((p) => p.words).join(' ')).toMatch(/how much/i);
      // Negated portfolio closes, unrecognized group filters, trailing qualifiers, and negated/vague history repeats (tested against 'full' profile!)
      for (const line of [
        "I don't want to close my losers",
        "I'd rather not close my losers",
        "I'm not going to close my losers",
        "don't repeat yesterday's trade",
        "never run yesterday's trade again",
        'nicht wie gestern nochmal machen',
        "Let's do yesterday's trade again with that same stop distance in percent, just dial the size back a touch, I slept terribly.",
        'close all my stock positions',
        'close all my stocks',
        'close all my memecoins',
        'close half of all my stock positions',
        'close all my positions in shib',
        'close all my positions in solan',
        'close all positions with isolated margin',
        "close everything that isn't red",
        'close all positions that are not in profit',
        'close all non-profitable positions',
      ]) {
        const r = run(line, { profile: 'full' });
        expect(r.draft, line).toBeNull();
        expect(r.problems.length, line).toBeGreaterThan(0);
      }
      // Alternate exclusion phrasings ("apart from", "other than", "excluding") exclude instead of inverting
      expect(run('close everything apart from my losers').draft).toEqual<Draft>({
        do: 'close all',
        except: ['SOL-PERP', 'LINK-PERP', 'HYPE-PERP'],
      });
      expect(run('close everything other than my winners').draft).toEqual<Draft>({
        do: 'close all',
        except: ['BTC-PERP', 'ETH-PERP', 'AVAX-PERP'],
      });
      expect(run('close everything excluding btc').draft).toEqual<Draft>({
        do: 'close all',
        except: ['BTC-PERP'],
      });
      // Sentence-ending period must never drop trailing margin mode ("isolated.")
      const isoLev = run('Switch my solana leverage to fifteen x isolated.', { profile: 'empty' });
      expect(isoLev.draft).toEqual<Draft>({ do: 'leverage', market: 'SOL-PERP', leverage: '15', marginMode: 'isolated' });
    });

    it('never drops portfolio filters via preamble stripping or turns a named single-market close into close-all', () => {
      const worst = run('whichever position is losing me the most money right now, close it, all of it', { here: 'BTC-PERP' });
      expect(worst.draft).toEqual<Draft>({ do: 'close', market: 'SOL-PERP', share: '1', kind: 'market' });

      const singleEth = run('jo der trade nervt mich komplett mach mal meine komplette ethereum short position zu einfach alles closen');
      expect(singleEth.draft).toEqual<Draft>({ do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' });

      const battery = run(
        "okay my phone's on like two percent so real quick out of all the perps i've got open close the smallest one by dollar value just get me all the way out of that one",
      );
      expect(battery.draft).toEqual<Draft>({ do: 'close', market: 'HYPE-PERP', share: '1', kind: 'market' });

      const marketDrop = run('market is down four percent today so close all my losers');
      expect(marketDrop.draft).toEqual<Draft>({ do: 'close all', only: ['SOL-PERP', 'LINK-PERP', 'HYPE-PERP'] });

      const singleRedLink = run(
        'you know what i keep staring at this chainlink position all morning and it just sits there being red and my tea got cold twice so yeah close the whole chainlink position im done with it',
      );
      expect(singleRedLink.draft).toEqual<Draft>({ do: 'close', market: 'LINK-PERP', share: '1', kind: 'market' });

      const preambleAtPrice = run(
        'okay so i was on the phone with my accountant right and he thinks ethereum is way overvalued at fourteen hundred so yeah fine lets short eight hundred dollars of eth stop two percent above entry and take profit at two r',
        { profile: 'empty' },
      );
      expect(preambleAtPrice.draft).toEqual<Draft>({
        do: 'open',
        market: 'ETH-PERP',
        side: 'short',
        size: { in: 'quote', amount: '800' },
        kind: 'market',
        stop: '1499.5',
        target: '1411.3',
      });

      // Never invert "keep my winners/losers and close the rest" into closing the kept group, and keep ALL excluded markets!
      const keepWin = run('keep my winners and close the rest');
      expect(keepWin.draft).toEqual<Draft>({ do: 'close all', except: ['BTC-PERP', 'ETH-PERP', 'AVAX-PERP'] });

      const keepLose = run('keep my losers and close the rest');
      expect(keepLose.draft).toEqual<Draft>({ do: 'close all', except: ['SOL-PERP', 'LINK-PERP', 'HYPE-PERP'] });

      const keepTwo = run('leave ethereum and avalanche alone and close the rest');
      expect(keepTwo.draft).toEqual<Draft>({ do: 'close all', except: ['ETH-PERP', 'AVAX-PERP'] });

      // Never turn a favourable move ("get me out if it goes up 5%" on a long, "drops 3%" on a short) into a stop on the wrong side!
      const favLongNoStop = run('long btc 500 dollars, get me out if it goes up 5%', { profile: 'empty' });
      expect(favLongNoStop.draft).toBeNull();
      const favLongWithStop = run('long btc 500 dollars, stop 2%, get me out if it goes up 5%', { profile: 'empty' });
      expect(favLongWithStop.draft).toEqual<Draft>({
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'quote', amount: '500' },
        kind: 'market',
        stop: '44148',
        target: '47301',
      });
      const favShortNoStop = run('short eth 500 dollars, get me out if it drops 3%', { profile: 'empty' });
      expect(favShortNoStop.draft).toBeNull();
    });

    it('never lets fractional coin quantities ("an eighth of a bitcoin") become % of free balance or turns "halbe <coin> Position" into 0.5 coins', () => {
      const r = run('go long an eighth of a bitcoin at market hard stop forty three thousand nine hundred and seventy five', {
        profile: 'empty',
      });
      expect(r.draft).toEqual<Draft>({
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'base', amount: '0.125' },
        kind: 'market',
        stop: '43975',
        target: 'none',
      });

      // Closing "halbe <coin> Position" / "half a <coin> position" closes 50% share, NEVER 0.5 base coins!
      expect(run('schließ die halbe Solana Position').draft).toEqual<Draft>({
        do: 'close',
        market: 'SOL-PERP',
        share: '0.5',
        kind: 'market',
      });
      expect(run('schließ die halbe ETH Position').draft).toEqual<Draft>({
        do: 'close',
        market: 'ETH-PERP',
        share: '0.5',
        kind: 'market',
      });
      expect(run('close half a sol position').draft).toEqual<Draft>({
        do: 'close',
        market: 'SOL-PERP',
        share: '0.5',
        kind: 'market',
      });
      expect(run('close half a sol long').draft).toEqual<Draft>({
        do: 'close',
        market: 'SOL-PERP',
        share: '0.5',
        kind: 'market',
      });
      expect(run('close a quarter of a sol position').draft).toEqual<Draft>({
        do: 'close',
        market: 'SOL-PERP',
        share: '0.25',
        kind: 'market',
      });
      // Opening "half a sol position" is vague (never 0.5 SOL)
      expect(run('long half a sol position stop 3%', { profile: 'empty' }).draft).toBeNull();
    });

    it('never drops leading-dot decimals or lets history stop/target prices hijack trade size', () => {
      const addBtc = run(
        'ugh i cant stand watching bitcoin sit right here doing nothing while my funding bleeds whatever just add zero point one btc long to my position no stop needed',
        { here: 'BTC-PERP' },
      );
      expect(addBtc.draft).toEqual<Draft>({
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'base', amount: '0.1' },
        kind: 'market',
        stop: 'none',
        target: 'none',
      });

      const histStop = run(
        "run yesterday's trade back double the number of coins this time though and override the stop put it at fifty five dollars flat take profit at sixty two",
      );
      expect(histStop.draft).toEqual<Draft>({
        do: 'open',
        market: 'SOL-PERP',
        side: 'long',
        size: { in: 'base', amount: '40' },
        kind: 'market',
        stop: '55',
        target: '62',
      });

      const histTarget = run(
        "Run back yesterday's trade, um, a quarter of the original size though, and put a take profit in at sixty one dollars fifty.",
      );
      expect(histTarget.draft).toEqual<Draft>({
        do: 'open',
        market: 'SOL-PERP',
        side: 'long',
        size: { in: 'base', amount: '5' },
        kind: 'market',
        stop: '55.777',
        target: '61.5',
      });
    });

    it('refuses close/exit/cancel/flip on yesterday trades and never closes positions for plural stops/targets or take-profit orders', () => {
      for (const line of [
        "close yesterday's sol trade",
        'close the trade from yesterday',
        "exit yesterday's long",
        "cancel yesterday's trade",
        "flip yesterday's trade",
        "set the stop on my sol position to the exact same price i used on yesterday's sol trade",
        "move my sol stop to the same level as yesterday's trade",
        "cut my sol position by the same amount as yesterday's trade",
        'flip my eth position, same size as yesterday',
        "show me yesterday's trade",
        "I lost money on yesterday's trade",
        "what was yesterday's trade",
        "yesterday's trade was brutal",
        'schließ den Trade von gestern',
        'put a take profit on my winners',
        'set a take profit on my winners',
        'add a take profit to my longs',
        'kill the stops on my losers',
        'cut the targets on my winners',
        'remove the stopps on my losers',
        'clear the tps on my winners',
      ]) {
        const r = run(line, { here: 'BTC-PERP' });
        expect(r.draft, `must refuse "${line}"`).toBeNull();
        expect(r.problems.length, `must explain refusal for "${line}"`).toBeGreaterThan(0);
      }
    });

    it('reverses repeated history trades on "other side"/"other way" and filters by named historical side', () => {
      // Yesterday's closed trade in default profile is a 20 SOL LONG; asking for "yesterday's short" must refuse, never open a long.
      for (const line of ["run yesterday's short again", "repeat yesterday's sol short", 'repeat my last short']) {
        const r = run(line);
        expect(r.draft, `must refuse mismatched side "${line}"`).toBeNull();
        expect(r.problems[0]?.words).toMatch(/No (?:recent closed )?short trade/);
      }

      // Mirror: when yesterday's closed trade was a SHORT, asking for "yesterday's long" must refuse, never open a short.
      const onlyShort: Mine = { ...mine('full'), pos: [], trades: [{ ...YESTERDAY_SOL, dir: -1, stop: parse('61.8') }] };
      const mirror = say(onlyShort, look, listed, "run yesterday's long again", null);
      expect(mirror.draft).toBeNull();
      expect(mirror.problems[0]?.words).toMatch(/No long trade from yesterday/);

      // Asking for the same trade on the other side / the other way must flip yesterday's SOL long to SHORT.
      const flatWithHistory: Mine = { ...mine('full'), pos: [] };
      for (const line of ['same as yesterday but on the other side', 'same as yesterday but the other way']) {
        const r = say(flatWithHistory, look, listed, line, null);
        expect(r.draft, `must flip side for "${line}"`).toEqual<Draft>({
          do: 'open',
          market: 'SOL-PERP',
          side: 'short',
          size: { in: 'base', amount: '20' },
          kind: 'market',
          stop: '59.227',
          target: 'none',
        });
      }
    });

    it('never glues following leverage, percent, or stop numbers onto dollars as cents', () => {
      const lev = run('long btc 500 dollars 20 times leverage stop 2%', { profile: 'empty' });
      expect(lev.draft).toEqual<Draft>({
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'quote', amount: '500' },
        kind: 'market',
        leverage: '20',
        stop: '44148',
        target: 'none',
      });

      const levSpoken = run('long bitcoin five hundred dollars twenty x stop two percent', { profile: 'empty' });
      expect(levSpoken.draft).toEqual<Draft>({
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'quote', amount: '500' },
        kind: 'market',
        leverage: '20',
        stop: '44148',
        target: 'none',
      });

      const pctStop = run('long btc 500 dollars 10 percent stop', { profile: 'empty' });
      expect(pctStop.draft).toEqual<Draft>({
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'quote', amount: '500' },
        kind: 'market',
        stop: '40544',
        target: 'none',
      });

      const twoSizes = run('long btc 500 dollars 20 sol stop 2%', { profile: 'empty' });
      expect(twoSizes.draft).toBeNull();

      const explicitCents = run('add eighty seven dollars fifty in margin to that ETH short');
      expect(explicitCents.draft).toEqual<Draft>({
        do: 'margin',
        market: 'ETH-PERP',
        change: 'add',
        amount: '87.5',
      });
    });

    it('never drops compound coin-name qualifiers or scheduled/event timing clauses in spoken prose', () => {
      for (const line of [
        'long 500 dollars of bitcoin cash stop 3%',
        'long 500 bucks of ethereum classic stop 3%',
        'close my ethereum classic right now',
        'buy 500 dollars of wrapped bitcoin',
        'long 500 dollars of bitcoin sv stop 3%',
        'long 500 dollars of bitcoin on friday stop 3%',
        'long 500 dollars of bitcoin after the cpi print stop 3%',
        'long 500 dollars of bitcoin before the fomc decision stop 3%',
        'long 500 dollars of bitcoin at the open stop 3%',
        'close my eth at the close',
        'buy 500 dollars of bitcoin on january 15',
        'kauf bitcoin für 500 dollar am freitag',
        'long 500 dollars of bitcoin nach den zahlen stop 3%',
      ]) {
        const r = run(line, { profile: 'empty' });
        expect(r.draft, `must refuse "${line}"`).toBeNull();
        expect(r.problems.length, `must explain refusal for "${line}"`).toBeGreaterThan(0);
      }
      // Closing an unlisted compound coin while holding ETH must also refuse.
      const closeClassic = run('close my ethereum classic right now');
      expect(closeClassic.draft).toBeNull();

      // Group spot/coin closes must NEVER close perp positions, and "close my btc long and double it" must NEVER drop "double".
      for (const line of [
        'close all my coins',
        'close all spot',
        'close half of my coins',
        'sell all my coins',
        'close all spot positions',
        'close all my spot except btc',
        'close my btc long and double it',
        'buy 500 dollars of bitcoin priced at 44000',
        'buy 500 dollars of bitcoin trading at 44000',
        "close half of everything that's red at 60",
        'close half my biggest position at 46000',
        'close 25% of my losers at 55',
        'same as yesterday but half at 56',
        'same as yesterday double size 100',
        'decrease my btc long by 500 dollars',
        'lighten my btc long by 500 dollars',
        'lower my btc long by 500 dollars',
        'taper my btc long by 500 dollars',
        'increase my btc long by 500 dollars',
      ]) {
        const r = run(line);
        expect(r.draft, `must refuse "${line}"`).toBeNull();
        expect(r.problems.length, `must explain refusal for "${line}"`).toBeGreaterThan(0);
      }
      // "Unload" is a sale like any other: the same part of the same long as "close" says, and nothing else.
      const unloads = run('unload 500 dollars of my btc long');
      expect(unloads.draft).toMatchObject({ do: 'close', market: 'BTC-PERP', kind: 'market' });
      expect(unloads.draft).toEqual(run('close 500 dollars of my btc long').draft);

      // Singular side qualifiers ("biggest short", "smallest short", "losing short", "worst long") MUST filter by side!
      expect(run('close my biggest short').draft).toEqual<Draft>({ do: 'close', market: 'ETH-PERP', share: '1', kind: 'market' });
      expect(run('close my smallest short').draft).toEqual<Draft>({ do: 'close', market: 'HYPE-PERP', share: '1', kind: 'market' });
      expect(run('close my losing short').draft).toEqual<Draft>({ do: 'close', market: 'HYPE-PERP', share: '1', kind: 'market' });
      expect(run('close my worst long').draft).toEqual<Draft>({ do: 'close', market: 'SOL-PERP', share: '1', kind: 'market' });

      // "the whole lot" means all, NEVER silently rewriting a close into selling spot coins!
      const wholeLotPerp = run('close my bitcoin, the whole lot');
      expect(wholeLotPerp.draft).toEqual<Draft>({ do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' });
      const wholeLotBoth: Mine = {
        ...mine('full'),
        coins: [{ where: 'trading', market: 'BTC-USDC', amount: parse('0.1') }],
      };
      const ambiguousLot = say(wholeLotBoth, look, listed, 'close my bitcoin, the whole lot', null);
      expect(ambiguousLot.draft).toBeNull();
      expect(ambiguousLot.next).toEqual(['close BTC-PERP', 'close BTC-USDC']);
    });

    it('refuses ordinal-qualified ranks and never treats "third" or "quarter" before a rank as a close share', () => {
      for (const line of [
        'close my second biggest position',
        'close my third biggest position',
        'close my third worst position',
        'close my 2nd largest position',
        'close my next biggest position',
        'close my quarter worst position',
        'close my zweitgrößte position',
        'close my top 2 positions',
        'close my second position',
        'leave my biggest winner alone and close the rest',
        'repeat my second to last trade',
      ]) {
        const r = run(line, { here: 'BTC-PERP' });
        expect(r.draft, line).toBeNull();
        expect(
          r.problems.some((p) => p.weight === 'stops'),
          line,
        ).toBe(true);
      }

      // Fractional shares followed by "of" still work on single ranked positions
      const thirdOfBiggest = run('close a third of my biggest position');
      expect(thirdOfBiggest.draft?.do).toBe('close');
      if (thirdOfBiggest.draft?.do === 'close') {
        expect(thirdOfBiggest.draft.market).toBe('BTC-PERP');
        expect(Number(thirdOfBiggest.draft.share)).toBeCloseTo(1 / 3, 5);
      }
      const quarterOfBest = run('close a quarter of my best performing position');
      expect(quarterOfBest.draft).toEqual<Draft>({ do: 'close', market: 'BTC-PERP', share: '0.25', kind: 'market' });
    });

    it('requires profit > 0 for winner/best picks and profit < 0 for loser/worst picks', () => {
      const full = mine('full');
      const allRed: Mine = { ...full, pos: full.pos.filter((p) => (p.profit ?? 0n) < 0n) };
      const allGreen: Mine = { ...full, pos: full.pos.filter((p) => (p.profit ?? 0n) > 0n) };

      for (const line of [
        'close my biggest winner',
        'close my best winner',
        'close my best position',
        'close my biggest winning position',
      ]) {
        const r = say(allRed, look, listed, line, 'SOL-PERP');
        expect(r.draft, `allRed: ${line}`).toBeNull();
        expect(
          r.problems.some((p) => p.weight === 'stops'),
          `allRed: ${line}`,
        ).toBe(true);
      }
      for (const line of [
        'close my biggest loser',
        'close my worst loser',
        'close my worst position',
        'close my biggest losing position',
      ]) {
        const r = say(allGreen, look, listed, line, 'BTC-PERP');
        expect(r.draft, `allGreen: ${line}`).toBeNull();
        expect(
          r.problems.some((p) => p.weight === 'stops'),
          `allGreen: ${line}`,
        ).toBe(true);
      }

      // Cross-sign picks still work when positions of that sign exist
      const worstWinner = say(allGreen, look, listed, 'close my worst winner', null);
      expect(worstWinner.draft).toEqual<Draft>({ do: 'close', market: 'AVAX-PERP', share: '1', kind: 'market' });
      const bestLoser = say(allRed, look, listed, 'close my best loser', null);
      expect(bestLoser.draft).toEqual<Draft>({ do: 'close', market: 'HYPE-PERP', share: '1', kind: 'market' });
    });

    it('catches ASR alternative disagreements on close share, unlisted coins, missing stops, and vetoed alts', () => {
      const shareDisagree = run('close half of my chain link long now', {
        here: 'SOL-PERP',
        alternatives: ['close half of my chain link long now', 'close all of my chain link long now'],
      });
      expect(shareDisagree.draft).toBeNull();
      expect(shareDisagree.problems.some((p) => p.weight === 'stops')).toBe(true);
      expect(shareDisagree.next.length).toBe(2);

      const coinDisagree = run('long btc $500 stop 2%', {
        profile: 'empty',
        alternatives: ['long btc $500 stop 2%', 'long xlm $500 stop 2%'],
      });
      expect(coinDisagree.draft).toBeNull();

      const missingStopAlt = run('long btc $500 stop 2%', {
        profile: 'empty',
        alternatives: ['long btc $500 stop 2%', 'long btc $500'],
      });
      expect(missingStopAlt.draft).toBeNull();

      const vetoedAlt = run('close half of my chain link long now', {
        alternatives: ['close half of my chain link long now', 'close most of my chain link long now'],
      });
      expect(vetoedAlt.draft).toBeNull();

      // Single-market "close all of my <coin>" parses cleanly when unambiguous
      const closeAllSingle = run('close all of my chain link long now');
      expect(closeAllSingle.draft).toEqual<Draft>({ do: 'close', market: 'LINK-PERP', share: '1', kind: 'market' });

      // Vague history stop commentary ("tighter stop, three percent felt like a lot") must NEVER reuse 3%
      const vagueHistStop = run(
        "run yesterday's trade back same size same direction but give it a tighter stop, three percent felt like a lot",
      );
      expect(vagueHistStop.draft).toBeNull();
      expect(vagueHistStop.problems.some((p) => p.weight === 'stops')).toBe(true);
    });

    it('never strips unresolved keep-open clauses or trailing pause/timing sentences', () => {
      for (const line of [
        'schließ alle Positionen, die beiden lass ich laufen',
        'schließ alle Positionen, die beiden können weiterlaufen',
        'close all my positions, leave the rest running',
        'Close all my positions. Actually wait.',
        'Long btc 500 dollars stop 2%. Later.',
        'Close all my positions. Hold on.',
        'Long eth 500 dollars stop 3%. Not yet.',
        'Close all my positions. Stop that.',
      ]) {
        const r = run(line, { profile: 'full', here: 'BTC-PERP' });
        expect(r.draft, line).toBeNull();
        expect(
          r.problems.some((p) => p.weight === 'stops'),
          line,
        ).toBe(true);
      }

      // With an explicit `außer` exclusion naming the kept markets, the trailing remark stays safe
      const namedExcept = run('schließ alle Positionen außer BTC und ETH, die beiden lass ich laufen');
      expect(namedExcept.draft).toEqual<Draft>({ do: 'close all', except: ['BTC-PERP', 'ETH-PERP'] });
    });

    it('never turns commentary P&L percentages ("im down 5%", "im up 5%") into a partial close share', () => {
      expect(run('close everything, im down 5%').draft).toEqual<Draft>({ do: 'close all' });
      expect(run('close btc im up 5%').draft).toEqual<Draft>({ do: 'close', market: 'BTC-PERP', share: '1', kind: 'market' });
      expect(run("close half of btc, i'm up 5% today").draft).toEqual<Draft>({
        do: 'close',
        market: 'BTC-PERP',
        share: '0.5',
        kind: 'market',
      });
      expect(run('cut everything, im down 5%').draft).toEqual<Draft>({ do: 'close all' });
      expect(run('trim btc down by 25%').draft).toEqual<Draft>({ do: 'close', market: 'BTC-PERP', share: '0.25', kind: 'market' });
      expect(run('cut my btc down 25%').draft).toEqual<Draft>({ do: 'close', market: 'BTC-PERP', share: '0.25', kind: 'market' });
      expect(run('cut down 25% of my btc').draft).toEqual<Draft>({ do: 'close', market: 'BTC-PERP', share: '0.25', kind: 'market' });
    });

    it('only applies portfolio leverage/margin filter guards when a portfolio group is named', () => {
      expect(run('sell 500 dollars of eth 10x stop 1500', { profile: 'empty' }).draft).toEqual<Draft>({
        do: 'open',
        market: 'ETH-PERP',
        side: 'short',
        size: { in: 'quote', amount: '500' },
        kind: 'market',
        leverage: '10',
        stop: '1500',
        target: 'none',
      });
      // Group-level leverage/margin filtering still refuses safely
      const groupLev = run('close all positions with 10x leverage');
      expect(groupLev.draft).toBeNull();
      expect(groupLev.problems.some((p) => p.weight === 'stops')).toBe(true);
      const groupIso = run('close all my losers with isolated margin');
      expect(groupIso.draft).toBeNull();
      expect(groupIso.problems.some((p) => p.weight === 'stops')).toBe(true);
    });

    it('applies closePart filters, honors combined coin+group keeps, and refuses fractional keeps in leave-rest clauses', () => {
      expect(run('leave btc alone and close all the other losers').draft).toEqual<Draft>({
        do: 'close all',
        only: ['SOL-PERP', 'LINK-PERP', 'HYPE-PERP'],
      });
      expect(run('keep btc open and close the rest of my longs').draft).toEqual<Draft>({
        do: 'close all',
        only: ['SOL-PERP', 'LINK-PERP', 'AVAX-PERP'],
      });
      expect(run('leave solana and my winners alone and close the rest').draft).toEqual<Draft>({
        do: 'close all',
        except: ['BTC-PERP', 'ETH-PERP', 'AVAX-PERP', 'SOL-PERP'],
      });
      const halfKeep = run('keep half my winners and close the rest');
      expect(halfKeep.draft).toBeNull();
      expect(halfKeep.problems.some((p) => p.weight === 'stops')).toBe(true);
      const unknownCloseMod = run('leave btc alone and close the other memecoins');
      expect(unknownCloseMod.draft).toBeNull();
    });

    it('refuses to reuse yesterday’s stop when it was trailed to breakeven or profit', () => {
      const base = mine('full');
      const trailedLong: Mine = {
        ...base,
        trades: [{ ...base.trades![0]!, entry: parse('60'), stop: parse('63') }],
      };
      const breakevenLong: Mine = {
        ...base,
        trades: [{ ...base.trades![0]!, entry: parse('60'), stop: parse('60') }],
      };
      const trailedShort: Mine = {
        ...base,
        trades: [{ ...base.trades![0]!, dir: -1, entry: parse('60'), stop: parse('57') }],
      };
      for (const m of [trailedLong, breakevenLong, trailedShort]) {
        const r = say(m, look, listed, 'same as yesterday', null);
        expect(r.draft).toBeNull();
        expect(r.problems.some((p) => p.weight === 'stops' && p.field === 'stop')).toBe(true);
      }
    });

    it('refuses unhandled post-group qualifiers (thresholds, age, relative/participle clauses) instead of widening the close', () => {
      for (const line of [
        'close all positions down 5%',
        'close all positions up 5%',
        'everything down five percent, close it',
        'all my positions down 5% close them',
        'every position up 5%, close it',
        'alles 5% im minus, mach zu',
        'alle meine positionen 5% im minus schließen',
        'close all positions older than a week',
        'close all positions worth over 1000',
        'close all my losers down more than 100 dollars',
        'close all my positions that are stocks',
        'close all my positions, the ones that are stocks',
        'close all my positions, stocks only',
        'close all my positions that are crypto',
        'close all my positions that are red and stocks',
        'close all my losers that I opened today',
        'close all my losers I opened today',
        'close all my positions opened today',
        'close all my positions held since monday',
        'close all my positions where funding is negative',
        'leave btc alone and close all my other positions that are stocks',
        'schließ alle Positionen, die Aktien sind',
        'schließ alle Positionen, die ich heute aufgemacht habe',
      ]) {
        const r = run(line);
        expect(r.draft, line).toBeNull();
        expect(
          r.problems.some((p) => p.weight === 'stops'),
          line,
        ).toBe(true);
      }

      // Known relative filters still work accurately and never widen
      expect(run('close all my positions that are in the red').draft).toEqual<Draft>({
        do: 'close all',
        only: ['SOL-PERP', 'LINK-PERP', 'HYPE-PERP'],
      });
      expect(run('close all my positions that are long').draft).toEqual<Draft>({
        do: 'close all',
        only: ['BTC-PERP', 'SOL-PERP', 'LINK-PERP', 'AVAX-PERP'],
      });
      expect(run('close all my positions that are open right now').draft).toEqual<Draft>({ do: 'close all' });
    });

    it('reports unread trade history honestly and starts reading a lazy trades store on demand', () => {
      let readRequested = 0;
      const unreadLook: Look = { ...look, readTrades: () => void (readRequested += 1) };
      const { trades: _omitted, ...withoutTrades } = mine('full');
      const unreadRes = say(withoutTrades, unreadLook, listed, 'same as yesterday', null);
      expect(unreadRes.draft).toBeNull();
      expect(readRequested).toBe(1);
      expect(unreadRes.problems[0]?.words).toMatch(/hasn’t loaded yet/i);
      expect(unreadRes.problems[0]?.words).not.toMatch(/no .*trade.*was found/i);

      // Through createSay with a lazy Live<trades> store: first call reports unread & starts watching once;
      // once settled to known, retry immediately resolves the trade.
      const known = <T>(value: T): Live<T> => ({ read: () => ({ is: 'known', value, at: NOW }), watch: () => () => undefined });
      type ClosedList = NonNullable<SayDeps['trades']> extends Live<infer U> ? U : never;
      let tradesState: Known<ClosedList> = { is: 'loading' };
      let watchCalls = 0;
      const listeners = new Set<() => void>();
      const lazyTrades: NonNullable<SayDeps['trades']> = {
        read: () => tradesState,
        watch(cb) {
          watchCalls += 1;
          listeners.add(cb);
          return () => void listeners.delete(cb);
        },
      };
      const quotes: Record<MarketId, { mark: string; bid: string; ask: string }> = Object.fromEntries(
        Object.entries(P).map(([id, [mark]]) => [id, { mark, bid: mark, ask: mark }]),
      );
      const sayWithLazy = createSay({
        markets: known(listed),
        quotes: known(quotes),
        account: known({ equity: '10000', free: '10000' }),
        positions: known([]),
        orders: known([]),
        holdings: known([]),
        watchlist: known(['BTC-PERP']),
        trades: lazyTrades,
        setting: () => ({ leverageBps: 50_000, marginMode: 'cross' }),
        lastRisk: () => null,
      });

      const first = sayWithLazy('repeat my last trade', null);
      expect(first.draft).toBeNull();
      expect(watchCalls).toBe(1);
      expect(first.problems[0]?.words).toMatch(/hasn’t loaded yet/i);
      expect(first.problems[0]?.words).not.toMatch(/no recent closed/i);

      // Second call while still loading reuses the single watch instead of leaking a second watcher
      const second = sayWithLazy('repeat my last trade', null);
      expect(second.draft).toBeNull();
      expect(watchCalls).toBe(1);

      // Unknown error reason is surfaced honestly
      tradesState = { is: 'unknown', why: 'Sign in to see it.' };
      const signedOut = sayWithLazy('repeat my last trade', null);
      expect(signedOut.draft).toBeNull();
      expect(signedOut.problems[0]?.words).toBe('Sign in to see it.');

      // Once trades loads, the same request succeeds
      tradesState = {
        is: 'known',
        at: NOW,
        value: [
          {
            market: 'SOL-PERP',
            side: 'long',
            size: '20',
            entry: '60',
            openedAt: YEST_OPEN,
            closedAt: YEST_CLOSE,
            said: { stop: '58.2', amount: '-36', price: '0', slippage: '0', funding: '0', fees: '0' },
          },
        ],
      };
      for (const cb of listeners) cb();
      const loaded = sayWithLazy('repeat my last trade', null);
      expect(loaded.draft).toEqual<Draft>({
        do: 'open',
        market: 'SOL-PERP',
        side: 'long',
        size: { in: 'base', amount: '20' },
        kind: 'market',
        stop: '55.777',
        target: 'none',
      });
    });
  });

  describe('natural spoken trade journeys', () => {
    it('handles rambling self-corrections ("bitcoin, no wait, make it ethereum...")', () => {
      const r = run(
        'Uh, buy me like five hundred bucks of bitcoin and, no wait, make it ethereum, and get me out if it drops three percent',
        { profile: 'empty', here: 'ETH-PERP' },
      );
      expect(r.draft).toEqual<Draft>({
        do: 'open',
        market: 'ETH-PERP',
        side: 'long',
        size: { in: 'quote', amount: '500' },
        kind: 'market',
        stop: '1426',
        target: 'none',
      });
    });

    it('handles portfolio P&L partial closes ("close half of everything that is red")', () => {
      const r = run("Close half of everything that's red.");
      expect(r.draft).toEqual<Draft>({
        do: 'close all',
        only: ['SOL-PERP', 'LINK-PERP', 'HYPE-PERP'],
        share: '0.5',
      });
    });

    it('handles German & Denglisch trades, compound numbers, and exclusions', () => {
      const deOpen = run('geh mal long Bitcoin für zweitausendfünfhundert Dollar mit drei Prozent Stopp', { profile: 'empty' });
      expect(deOpen.draft).toEqual<Draft>({
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'quote', amount: '2500' },
        kind: 'market',
        stop: '43698',
        target: 'none',
      });

      const deHist = run('von den Trades gestern den auf Solana nochmal, halbe Coinmenge, gleicher Stop in Prozent');
      expect(deHist.draft).toEqual<Draft>({
        do: 'open',
        market: 'SOL-PERP',
        side: 'long',
        size: { in: 'base', amount: '10' },
        kind: 'market',
        stop: '55.777',
        target: 'none',
      });
    });

    it('handles dictation homophones ("sole" -> SOL) when unambiguous', () => {
      const r = run('long sole five hundred bucks stop three percent', { profile: 'empty' });
      expect(r.draft).toEqual<Draft>({
        do: 'open',
        market: 'SOL-PERP',
        side: 'long',
        size: { in: 'quote', amount: '500' },
        kind: 'market',
        stop: '55.777',
        target: 'none',
      });
    });

    it('guards short/long trade filters, compound exclusions, history risk/size/date/margin, reduce-to, share-after-except, relative stop moves, group unions, stories, and local-day yesterday', () => {
      // 1. "short trades" / "long trades" filter strictly by side
      expect(run('Close half of all my short trades').draft).toEqual<Draft>({
        do: 'close all',
        only: ['ETH-PERP', 'HYPE-PERP'],
        share: '0.5',
      });
      expect(run('Close half of all my long trades').draft).toEqual<Draft>({
        do: 'close all',
        only: ['BTC-PERP', 'SOL-PERP', 'LINK-PERP', 'AVAX-PERP'],
        share: '0.5',
      });

      // 2. Compound exclusions never invert the inclusion filter
      expect(run('Close all my red positions except red shorts').draft).toEqual<Draft>({
        do: 'close all',
        only: ['SOL-PERP', 'LINK-PERP'],
      });
      expect(run('Close all my green positions except green longs').draft).toEqual<Draft>({
        do: 'close',
        market: 'ETH-PERP',
        share: '1',
        kind: 'market',
      });

      // 3. Risk sizing on history repeats sizes by risk, never notional dollars
      expect(run('Risk $50 same as yesterday stop 2%').draft).toEqual<Draft>({
        do: 'open',
        market: 'SOL-PERP',
        side: 'long',
        size: { in: 'risk', amount: '50' },
        kind: 'market',
        stop: '56.352',
        target: 'none',
      });
      expect(run('same as yesterday risk 1% stop 2%').draft).toEqual<Draft>({
        do: 'open',
        market: 'SOL-PERP',
        side: 'long',
        size: { in: 'risk', amount: '292.12' },
        kind: 'market',
        stop: '56.352',
        target: 'none',
      });

      // 4. Reducing verb + "to" / "down to", nested fractions, and share after "except" / "but" all refuse
      for (const line of [
        'cut btc to 20%',
        'cut btc down to 20%',
        'trim btc to 20%',
        'trim btc to a quarter',
        'trim btc down to 0.1',
        'reduce btc to 20%',
        'reduce btc to half',
        'reduce sol to 10',
        'cut sol to a third',
        'reduce btc to 1000 dollars',
        'close half of half my btc',
        'close all but 20% of my btc',
        'close everything except half of btc',
        'close all but half my btc',
        'close everything except 25% of btc',
        'close half of everything except half of sol',
        'close all but 20%',
        'schließ alles außer die hälfte von btc',
      ]) {
        const r = run(line);
        expect(r.draft, line).toBeNull();
        expect(
          r.problems.some((p) => p.weight === 'stops'),
          line,
        ).toBe(true);
      }

      // 5. Relative percentage stop moves refuse (while absolute target prices and breakeven still pass)
      for (const line of [
        'move my btc stop down 2%',
        'move my btc stop up 1%',
        'raise my btc stop 1%',
        'tighten my btc stop 1%',
        'tighten my btc stop by 1%',
        'move my btc stop 1% higher',
        'btc stop up 1%',
        'move my eth stop down 1%',
        'move my eth stop up 1%',
        'bring my btc stop up 1%',
      ]) {
        const r = run(line);
        expect(r.draft, line).toBeNull();
      }
      expect(run('move my btc stop up to 44000').draft).toEqual<Draft>({
        do: 'protect',
        market: 'BTC-PERP',
        stop: '44000',
        target: 'keep',
      });
      expect(run('raise my btc stop to 44000').draft).toEqual<Draft>({
        do: 'protect',
        market: 'BTC-PERP',
        stop: '44000',
        target: 'keep',
      });

      // 6. History repeat safety: Nx the size, bare Nx, last week, isolated, half/double the stop, half the risk
      for (const line of [
        'same as yesterday 3x the size',
        'same as yesterday but 2x',
        'same as last week',
        'same as the day before yesterday',
        'wie vorgestern',
        'same as yesterday but isolated',
        'same as yesterday but half and double the stop',
        'same as yesterday but half the stop',
        'same as yesterday with half the risk',
      ]) {
        const r = run(line);
        expect(r.draft, line).toBeNull();
      }

      // 7. Two groups joined by "and" refuse instead of intersecting silently
      for (const line of [
        'close my winners and my shorts',
        'close my losers and my longs',
        'close all my longs and my losers',
        'close longs and losers',
        'close the red ones and the shorts',
      ]) {
        const r = run(line);
        expect(r.draft, line).toBeNull();
      }

      // 8. Past/unfulfilled intent, third-person stories, weak modals, and vague "up to <N>" refuse
      for (const line of [
        'my friend is long btc 500 stop 3%',
        'my friend is long sol 20 coins stop 3%',
        'she is short eth 500 dollars stop 3%',
        'i was going to close btc',
        'i was going to long btc 500 stop 3%',
        'i was gonna long btc 500 stop 3%',
        'i am long btc 500 stop 3%',
        'i could close btc',
        'someone told me to close btc',
        'they want me to close btc',
        'my wife wants me to close everything',
        'long btc up to 500 stop 3%',
      ]) {
        const r = run(line);
        expect(r.draft, line).toBeNull();
      }

      // 9. "Yesterday" resolves against the person's local calendar day (e.g. Bali UTC+8 at 07:00 on 26 Dec = 25 Dec 23:00Z)
      const baliTrades: PastTrade[] = [
        {
          market: 'ETH-PERP',
          dir: -1,
          size: parse('1'),
          entry: parse('1500'),
          stop: parse('1545'),
          openedAt: Date.parse('2026-12-25T10:00:00+08:00'),
          closedAt: Date.parse('2026-12-25T15:00:00+08:00'),
        },
        {
          market: 'SOL-PERP',
          dir: 1,
          size: parse('20'),
          entry: parse('60'),
          stop: parse('58.2'),
          openedAt: Date.parse('2026-12-24T18:00:00+08:00'),
          closedAt: Date.parse('2026-12-24T20:00:00+08:00'),
        },
      ];
      const baliMorning: Mine = {
        ...mine('empty'),
        trades: baliTrades,
        now: Date.parse('2026-12-26T07:00:00+08:00'),
        dayOffsetMin: 480,
      };
      const baliRes = say(baliMorning, look, listed, 'same as yesterday', null);
      expect(baliRes.draft).toEqual<Draft>({
        do: 'open',
        market: 'ETH-PERP',
        side: 'short',
        size: { in: 'base', amount: '1' },
        kind: 'market',
        stop: '1514.2',
        target: 'none',
      });

      // 10. Real Chrome SODA transcription quirks (and negative safety guards)
      expect(
        run('Uh yeah so by 500 bucks of Bitcoin no wait make it ethereum and get me out if it drops 3%', {
          profile: 'empty',
          here: 'ETH-PERP',
        }).draft,
      ).toEqual<Draft>({
        do: 'open',
        market: 'ETH-PERP',
        side: 'long',
        size: { in: 'quote', amount: '500' },
        kind: 'market',
        stop: '1426',
        target: 'none',
      });
      expect(run('Long Bitcoin $500 stopped 3%').draft).toEqual<Draft>({
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'quote', amount: '500' },
        kind: 'market',
        stop: '43698',
        target: 'none',
      });
      expect(run('mach mal 200 Dollar long auf Bitcoin nein mach 300 Dollar mit 3% Stopp').draft).toEqual<Draft>({
        do: 'open',
        market: 'BTC-PERP',
        side: 'long',
        size: { in: 'quote', amount: '300' },
        kind: 'market',
        stop: '43698',
        target: 'none',
      });
      expect(run('Cancel all my ethereum orders').draft).toEqual<Draft>({
        do: 'cancel',
        orders: 'all',
        market: 'ETH-PERP',
      });
      for (const safeRefuse of [
        'I got stopped at 43000 on btc',
        'mach mal 200 Dollar long auf Bitcoin nein mach nicht',
        'cancel all my buy orders on ethereum',
      ]) {
        expect(run(safeRefuse).draft, safeRefuse).toBeNull();
      }
    });
  });
});

/** "buy ETH-USDC 300 quote" of a sentence, with its stop and its leverage when they were said; or what is asked. */
const offered = (line: string): string => {
  const { draft, problems, next } = run(line, { profile: 'empty', owns: true });
  if (draft?.do !== 'open') return `asks: ${problems.map((p) => p.words).join(' ')} [${next.join(' | ')}]`;
  const { side, market, size, stop, leverage } = draft;
  return [side, market, size.amount, size.in, ...(stop === 'none' ? [] : [`stop ${stop}`]), ...(leverage ? [`${leverage}x`] : [])].join(
    ' ',
  );
};
const ETH_300 = 'long ETH-USDC 300 quote',
  BTC_500 = 'long BTC-USDC 500 quote';

// Catches: "Buy 500, no wait, 300 of eth" offered as $500 (seen on the beta, 26 Dec 2026), and the same in every other place of a sentence.
describe('the last correction counts', () => {
  it.each([
    ['Buy 500, no wait, 300 of eth', ETH_300],
    ['buy 500 of eth actually make that 300', ETH_300],
    ['buy 500 of eth, sorry, 300', ETH_300],
    ['buy 500 of eth I mean 300', ETH_300],
    ['buy 500 of eth, scratch that, 300', ETH_300],
    ["buy 500 of eth, let's say 300", ETH_300],
    ['buy not 500 but 300 of eth', ETH_300],
    ['buy 300 not 500 of eth', ETH_300],
    ['buy, uh, 500, no, 300 bucks of, um, ethereum', ETH_300],
    ['buy five hundred no wait three hundred of eth', ETH_300],
    ['kaufe 500 Dollar Ethereum, ich meine 300', ETH_300],
    ['kauf eth für 500, doch lieber 300', ETH_300],
    ['kauf mir 500 dollar ethereum, nee, 300', ETH_300],
    ['put 500 in eth, no wait, 300', ETH_300],
    ['buy 500 of eth, make that btc', BTC_500],
    ['buy ethereum, no wait, bitcoin for 500', BTC_500],
    ['buy bitcoin not ethereum for 500', BTC_500],
    ['kauf 500 dollar eth, nein btc', BTC_500],
    ['buy 500 of eth, no wait, 300 of btc', 'long BTC-USDC 300 quote'],
    ['sell, no, buy 500 of btc', BTC_500],
    ['long eth 500 no wait 300 stop 1400', 'long ETH-PERP 300 quote stop 1400'],
    ['long eth 500 stop 2%, no wait, 300', 'long ETH-PERP 300 quote stop 1440.7'],
    ['long eth 500 stop 2%, make that 3%', 'long ETH-PERP 500 quote stop 1426'],
    ['long eth 500 5x, make that 3x, stop 1400', 'long ETH-PERP 500 quote stop 1400 3x'],
    // Without an amount the number is the one it corrects, never how much.
    ['buy 500 of btc at 44000, no wait, at 43000', 'long BTC-USDC 500 quote'],
    ['short, no, long eth 500 stop 1400', 'long ETH-PERP 500 quote stop 1400'],
    ['long eth 500 stop 2%, no wait, short', 'short ETH-PERP 500 quote stop 1499.5'],
  ])('%s', (line, want) => expect(offered(line)).toBe(want));

  it.each([
    ['long eth 500 stop 1400 no wait 1450', /Which number .*1450.*\[long eth 1450 stop 1400 \| long eth 500 stop 1450\]/],
    ['long eth 500 leverage 5, no wait 3, stop 2%', /Which number .*3.*\[long eth 3 5x stop 2% \| long eth 500 3x stop 2%\]/],
    ['buy 500 or 300 of eth', /500 or 300\? Keep one\. \[buy 500 of eth \| buy 300 of eth\]/],
    ['long eth 500 stop 1400 no wait $1450', /Which number .*1450/],
    ['long eth stop 1400 no wait 1450', /^asks: How much\?/],
    ['buy eth at 1400, no wait, 1300', /^asks: How much\?/],
    ['long eth 5x, no wait, 3', /^asks: How much\?/],
    ['long eth 5x, no wait, 50', /Which number .*50\? \[long eth 50 5x \| long eth 50x\]/],
    ['long eth stop 1400 target 1600 no wait 1650', /Which number .*\[long eth stop 1650 target 1600 \| long eth stop 1400 target 1650\]/],
    ['long eth 500 stop 1400, I mean btc', /Stop 1400 was for ETH\. Say the stop for BTC\./],
    ['buy 500 of eth, actually no', /Cancelled/],
    ['buy 500 eth no wait forget it', /Cancelled/],
    ['kauf nicht eth', /negated/],
  ])('asks, or does nothing: %s', (line, want) => expect(offered(line)).toMatch(want));

  it('tells whoever reads the words again what was meant, and nothing of what was taken back', () => {
    const meant = (line: string) => run(line, { profile: 'empty', owns: true }).meant;
    expect(meant('Buy 500, no wait, 300 of eth stop 2%')).toBe('buy 300 of eth stop 2%');
    // Catches: the price that corrects a stop or a limit taken for how much, beside the one that was taken back.
    expect(meant('long eth stop 1400 no wait 1450')).toBe('long eth stop 1450');
    expect(meant('buy eth at 1400, no wait, 1300')).toBe('buy eth at 1300');
    expect(meant('long eth 5x, no wait, 3')).toBe('long eth 3x');
    expect(meant('long eth stop 2%, no wait, 3')).toBe('long eth stop 3%');
    expect(meant('long eth stop 2%, no wait, 300')).toBe('long eth 300 stop 2%');
    for (const line of ['buy 500 or 300 of eth', 'buy 500 of eth, never mind', 'long eth 500 stop 1400 no wait 1450', 'kauf nicht eth'])
      expect([line, meant(line)]).toEqual([line, null]);
  });
});

// Catches: "buy me five hundred dollars of bitcoin…" offered as a coin called ME (seen on the beta, 26 Dec 2026).
describe('an everyday word is a coin only where a coin stands', () => {
  it.each([
    ['buy me five hundred dollars of bitcoin…', BTC_500],
    ['BUY ME FIVE HUNDRED DOLLARS OF BITCOIN', BTC_500],
    ['can you buy me 500 dollars worth of bitcoin', BTC_500],
    ['put me 500 into bitcoin', BTC_500],
    ['kauf mir fünfhundert Dollar Bitcoin', BTC_500],
    ['buy me 2 eth', 'long ETH-USDC 2 base'],
    ['buy half an eth', 'long ETH-USDC 0.5 base'],
    ['buy half bitcoin', 'long BTC-USDC 0.5 base'],
    ['buy a grand of bitcoin no wait two grand', 'long BTC-USDC 2000 quote'],
    ['buy 2k of eth', 'long ETH-USDC 2000 quote'],
    ['long ME $50 no stop', 'long ME-PERP 50 quote'],
    ['buy $50 of ME no stop', 'long ME-PERP 50 quote'],
    ['buy $50 of near no stop', 'long NEAR-PERP 50 quote'],
  ])('%s', (line, want) => expect(offered(line)).toBe(want));

  it.each([
    ['buy ME', /How much\?.*ME-PERP/],
    ['buy 50 of ME', /Dollars or coins\? \$50, or 50 ME/],
    ['buy me 50', /Which market\?/],
    ['buy me', /Which market\?/],
    ['buy it now', /Which market\?/],
    ['buy near 500', /Dollars or coins\? \$500, or 500 NEAR/],
    ['buy eth near 1400', /I don’t know “near”/],
  ])('asks: %s', (line, want) => expect(offered(line)).toMatch(want));
});

// Catches: "give me 500 dollars of eth" answered with what that is worth, and a question about it taken for an order (26 Dec 2026).
describe('an amount somebody wants to have is a purchase, a question about it is none', () => {
  it.each([
    ['give me 500 dollars of eth', 'long ETH-USDC 500 quote'],
    ['i want 500 of eth', 'long ETH-USDC 500 quote'],
    ['Give me five hundred dollars of bitcoin.', BTC_500],
    ['gimme 500 of eth, no wait, 300', ETH_300],
    ["i'd like 300 dollars of eth please", ETH_300],
    ['i want half a bitcoin', 'long BTC-USDC 0.5 base'],
    ['gib mir 500 dollar bitcoin', BTC_500],
    ['ich möchte 300 dollar eth', ETH_300],
    ['ich möchte 300 dollar eth kaufen', ETH_300],
    ['i want 500 of eth, make that btc', BTC_500],
  ])('%s', (line, want) => expect(offered(line)).toBe(want));

  it.each([
    'how much is 500 dollars of eth?',
    'give me 500 dollars of eth?',
    'i want 0.5 btc in usd',
    'give me 2 eth in dollars',
    'give me the price of eth',
    'give me 3 reasons to buy eth',
    'i want 5% of eth',
    'i want 3 eth alerts',
    'i need a link',
    // The other way round: whoever wants a coin off or sold is never offered more of it.
    "i'll take 2 eth off",
    "i'll take 500 dollars of eth off",
    "i'll take 500 off eth",
    'i want 500 of eth gone',
    'i want 500 of eth sold',
    'i need 2 eth closed',
    'i want 500 of eth out',
    'give me 500 dollars for eth',
    'ich will 300 eth verkaufen',
    'ich möchte 300 dollar eth shorten',
    'ich will 300 eth loswerden',
    'gib mir 500 dollar für eth',
  ])('no order: %s', (line) => expect(run(line, { profile: 'empty', owns: true }).draft).toBeNull());
});

// Catches: "close move" with ETH on screen offered as closing ETH, and "cancel move" as cancelling every order, once MOVE is taken for a word.
it('never puts the coin on the screen, or all of them, in the place of the one that was named', () => {
  for (const line of [
    'close move',
    'close my move position',
    'flip move',
    'cancel move',
    'cancel my move orders',
    'stop near 1',
    'long sei $500 stop 5%',
    'close not',
  ]) {
    const { draft, problems } = run(line, { here: 'ETH-PERP', owns: true });
    expect([line, draft && 'market' in draft ? draft.market : draft]).not.toEqual([line, 'ETH-PERP']);
    expect([line, draft && draft.do === 'cancel' && !('market' in draft)]).not.toEqual([line, true]);
    expect([line, draft !== null || problems.length > 0]).toEqual([line, true]);
  }
  expect(run('buy move $500 no stop', { here: 'ETH-PERP', owns: true }).draft).toMatchObject({ market: 'MOVE-PERP' });
  // Said of the screen, these stay words.
  expect(run('buy me $500 no stop', { here: 'ETH-PERP' }).draft).toMatchObject({ market: 'ETH-PERP' });
  expect(run('close half now', { here: 'ETH-PERP' }).draft).toMatchObject({ do: 'close', market: 'ETH-PERP' });
});

// Catches: "buy eth 500 stop 2%" answered with a purchase of $500 without a word about the stop.
it('never drops a stop that was said for a coin', () => {
  expect(offered('buy ETH-USDC $500 no wait $300 stop 2%')).toMatch(
    /A coin gets its stop loss once it is yours\. Buy it without, or go long with it\? \[buy ETH-USDC \$300 \| long ETH-PERP \$300 stop 2%\]/,
  );
});
