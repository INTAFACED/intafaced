/**
 * The three pictures. Each is a page of today's phone app, the first two with the example in it and the last with the markets of this moment, and says at every moment `t` (in seconds) how it looks, whatever was seen
 * before: so it can be stopped, seen again and left at its end, and a phone that is busy opening the app misses nothing. None of them can send anything.
 */
import type { Shown, Today } from '../../base/phone-around.ts';
import {
  FALL,
  LAST,
  STOP_FIRST,
  STOP_HIGH,
  STOP_LOW,
  STOP_THEN,
  TARGET,
  TRADES,
  accountAt,
  began,
  dollars,
  orderAt,
  price,
  tradeAt,
} from './figures.ts';
import { face, row, sign, tile, way, wentOf } from './parts.ts';
import { WEEK } from './ways.ts';

export interface Scene {
  readonly title: string;
  readonly words: string;
  readonly go: string;
  /** In seconds. After them it rests as it is. */
  readonly long: number;
  readonly drawn: string;
  begins(at: HTMLElement): (t: number) => void;
}

const cut = (v: number): number => Math.min(1, Math.max(0, v)),
  /** How far `t` is between two moments. */ span = (t: number, a: number, b: number): number => cut((t - a) / (b - a)),
  /** It sets out and lands softly. */ soft = (k: number): number => k * k * (3 - 2 * k),
  /** A hand: quick, then ever slower. */ hand = (k: number): number => 1 - (1 - k) ** 3 * (1 + 0.6 * k);
const one = <T extends Element = HTMLElement>(at: ParentNode, what: string): T => at.querySelector<T>(what)!,
  /** Written only when it reads otherwise. */ say = (el: Element, words: string): void => {
    if (el.textContent !== words) el.textContent = words;
  },
  tone = (n: number): string => (n < 0 ? 'down' : n > 0 ? 'up' : '');

// ---------------------------------------------------------------- one question to the whole account

const QUESTION = 'what if everything falls 4%';
const MOST = 0.2,
  /** Where a result stands in the picture beside the week, from its top. */ high = (all: number): number => 30 - (all / 5_400_000) * 26,
  answers = (from: number, to: number): string =>
    Array.from({ length: 21 }, (_, i) => from + ((to - from) * i) / 20)
      .map((m, i) => `${i ? 'L' : 'M'}${((m + MOST) / MOST) * 50} ${high(accountAt(m).all).toFixed(2)}`)
      .join('');
const trade = (t: (typeof TRADES)[number]): string => {
  return `<div class="pa-trade" data-id="${t.id}">${face(t.id)}<div><b>${t.name ?? t.id}</b><small>${t.side} ${t.lever}×</small></div><div class="scale"><div class="track" style="--a:${(began(t) * 100).toFixed(2)}%"><i></i><em></em><u></u></div><small><span>${price(t.stop, t.digits)}</span><span>${price(t.target, t.digits)}</span></small></div><div class="end"><b></b><small></small></div></div>`;
};
const account: Scene = {
  title: 'Ask about your whole account',
  words: 'One question shows what you’d have left and which trades would close.',
  go: 'Continue',
  long: 7,
  drawn: `<div class="pa-home"><header class="pa-bar"><b>Home</b><span>Example account</span></header><div class="lead"><p class="asked"></p><strong><b></b><i></i></strong><p class="parts"><b></b><span>Trades <b></b></span><span>Coins <b></b></span></p></div><div class="pa-week" aria-hidden="true"><div class="week"><svg viewBox="0 0 100 65" preserveAspectRatio="none"><path class="under" d="${way(WEEK, 100)}V65H0z"/><path class="way" d="${way(WEEK, 100)}"/></svg><i style="top:${((WEEK.at(-1)! / 65) * 100).toFixed(1)}%"></i></div><div class="soon"><svg viewBox="0 0 100 60" preserveAspectRatio="none"><path class="from" d="M0 30H100"/><path class="way down" d="${answers(-MOST, 0)}"/><path class="way up" d="${answers(0, MOST)}"/></svg><div class="rule"><b></b><i></i></div></div><p><span>Past week</span><span>Now</span><span>−20%</span><span>+20%</span></p></div><section class="trades"><header><b>Open positions</b><b class="sum"></b></header>${TRADES.map(trade).join('')}</section><div class="pa-line">${sign('search', 19)}<span class="hint">Search, or say it</span><span class="said"></span><i></i>${sign('close', 16)}</div></div>`,
  begins(at) {
    const said = one(at, '.said'),
      line = one(at, '.pa-line'),
      asked = one(at, '.asked'),
      [whole, rest] = [one(at, '.lead strong b'), one(at, '.lead strong i')],
      parts = one(at, '.parts'),
      [all, ofTrades, ofCoins] = [one(parts, 'b'), one(parts, 'span:nth-of-type(1) b'), one(parts, 'span:nth-of-type(2) b')],
      rule = one(at, '.rule'),
      [told, dot] = [one(rule, 'b'), one(rule, 'i')],
      sum = one(at, '.sum'),
      rows = TRADES.map((t, i) => {
        const el = at.querySelectorAll<HTMLElement>('.pa-trade')[i]!;
        return { t, el, track: one(el, '.track'), result: one(el, '.end b'), state: one(el, '.end small') };
      });
    let was = -1;
    return (t) => {
      const letters = Math.round(QUESTION.length * span(t, 0.45, 1.7));
      say(said, QUESTION.slice(0, letters));
      line.classList.toggle('typed', letters > 0);
      line.classList.toggle('full', letters === QUESTION.length);
      // Every price falls together, by a tenth of a percent at a time so that what is written is what was reckoned, and each trade stops at its own stop loss.
      const fall = Math.round(FALL * 1_000 * soft(span(t, 1.95, 3.35))) / 1_000;
      at.style.setProperty('--stay', String(1 - 0.45 * soft(span(t, 3.35, 3.8)) + 0.45 * soft(span(t, 5.7, 6.2))));
      if (fall === was) return;
      was = fall;
      const now = accountAt(-fall),
        worth = dollars(now.worth),
        far = `${(fall * 100).toFixed(fall === FALL ? 0 : 1)}%`;
      say(asked, fall ? `If every price falls ${far}` : 'What it’s all worth');
      say(whole, worth.slice(0, -3));
      say(rest, worth.slice(-3));
      parts.classList.toggle('on', fall > 0);
      say(all, dollars(now.all, true));
      say(ofTrades, dollars(now.trades, true));
      say(ofCoins, dollars(now.coins, true));
      all.className = tone(now.all);
      ofTrades.className = tone(now.trades);
      ofCoins.className = tone(now.coins);
      rule.classList.toggle('on', fall > 0);
      rule.style.left = `${50 - (fall / MOST) * 50}%`;
      dot.style.top = `${(high(now.all) / 60) * 100}%`;
      say(told, `−${far}`);
      say(sum, dollars(now.open, true));
      sum.className = `sum ${tone(now.open)}`;
      for (const { t: of, el, track, result, state } of rows) {
        const { at: b, result: makes, ended } = tradeAt(of, -fall);
        track.style.setProperty('--b', `${(b * 100).toFixed(2)}%`);
        track.className = `track ${tone(makes)}`;
        say(result, dollars(makes, true));
        result.className = tone(makes);
        el.classList.toggle('ended', ended === 'stop');
        say(state, ended === 'stop' ? 'Stop loss hit' : 'Open');
      }
    };
  },
};

// ---------------------------------------------------------------- the stop is pulled, and the size goes with it

/** Half an hour each, and where they close. The day begins where it stood 4.03% higher, and ends at the price of now. */
const CLOSES = [
  1596.6, 1593, 1598, 1591, 1587, 1590, 1583, 1572, 1574, 1577, 1572, 1563, 1560, 1566, 1558, 1549, 1537, 1540, 1538, 1523, 1526, 1535,
  1539, 1537, 1545, 1550, 1541, 1536, 1542, 1538, 1523, 1521, 1511, 1500, 1508, 1504, 1512, 1514, 1521, 1519, 1537, 1544, 1533, 1529, 1518,
  1514, 1518, 1515, 1532.3,
];
const WICKS = [
  3.6, 1.4, 2.1, 5.6, 3.2, 2.3, 7, 4.3, 1.4, 4.2, 3.7, 6.5, 1.1, 2.5, 6.3, 2.7, 4.8, 2.9, 1.3, 2.1, 3.5, 1.7, 7.6, 8.4, 3.2, 1.4, 3.8, 4.1,
  1.3, 2.6, 9, 2.5, 7.5, 6.8, 1.5, 3.6, 4.8, 1.2, 7.3, 2.7, 4.3, 3, 6.1, 1.2, 4.2, 1.1, 2.4, 5.7,
];
/** The picture's own heights: 0 is 1,606 and 100 is 1,476. Volume stands under it. */
const TOP = 1606,
  yOf = (dollar: number): number => ((TOP - dollar) / 130) * 100;
const candles = CLOSES.slice(1)
  .map((close, i) => {
    const open = CLOSES[i]!,
      up = close > open,
      x = (i + 0.5) * 5,
      [a, b] = [yOf(Math.max(open, close)), yOf(Math.min(open, close))],
      traded = 2 + Math.abs(open - close) * 0.32 + WICKS[(i + 3) % 48]! * 0.25;
    // Its look stands on itself, because the magnifier shows the same drawing once more, and no sheet reaches in there.
    return `<g style="stroke:var(--of);fill:var(--of);--of:var(--${up ? 'up' : 'dn'})"><path vector-effect="non-scaling-stroke" d="M${x} ${(a - WICKS[i]! / 1.3).toFixed(2)}V${(b + WICKS[(i + 12) % 48]! / 2.6).toFixed(2)}"/><rect stroke="none" x="${x - 1.65}" y="${a.toFixed(2)}" width="3.300" height="${Math.max(0.6, b - a).toFixed(2)}" rx=".4"/><rect stroke="none" opacity=".26" x="${x - 1.65}" y="${(108 - traded).toFixed(2)}" width="3.300" height="${traded.toFixed(2)}"/></g>`;
  })
  .join('');
const level = (is: string, name: string, at: number): string =>
  `<div class="level ${is}" style="top:${((yOf(at / 10) / 108) * 100).toFixed(2)}%"><i></i><span>${name}</span><b>${is === 'stop' ? sign('drag', 12) : ''}<u>${price(at, 1)}</u></b></div>`;
/** Where the hand holds it at `t`: far down, up again, and down to where it stays. The size runs along, and what it may lose stands still. */
const heldAt = (t: number): number =>
  Math.round(
    STOP_FIRST +
      (STOP_LOW - STOP_FIRST) * soft(span(t, 1.9, 3.1)) +
      (STOP_HIGH - STOP_LOW) * soft(span(t, 3.4, 4.5)) +
      (STOP_THEN - STOP_HIGH) * soft(span(t, 4.8, 5.7)),
  );
const order: Scene = {
  title: 'Decide what you can lose',
  words: 'You say $100. Pull the stop loss: the size changes, the estimated loss doesn’t.',
  go: 'Continue',
  long: 8,
  drawn: `<div class="pa-order"><header class="pa-bar">${face('ETH')}<b>Long Ethereum</b><span>Example, nothing is sent</span></header><div class="asks"><div class="stays"><span>Loss at the stop loss</span><b>${dollars(10_000)}</b></div><div><span>Size</span><b class="size"></b></div></div><div class="pa-chart"><svg class="candles" viewBox="0 0 240 108" preserveAspectRatio="none" aria-hidden="true"><g id="pa-candles">${candles}</g></svg>${level('target', 'Take profit', TARGET)}${level('last', '', LAST)}<div class="level was" style="top:${((yOf(STOP_FIRST / 10) / 108) * 100).toFixed(2)}%"><i></i><u>${price(STOP_FIRST, 1)}</u></div>${level('stop', 'Stop loss', STOP_THEN)}<div class="loupe"><div class="seen"><svg preserveAspectRatio="none" aria-hidden="true"><use href="#pa-candles"/></svg><i></i></div><b></b><span></span></div><div class="pa-finger"></div></div><div class="hours" aria-hidden="true"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span></div><dl><div><dt>If the stop loss fires</dt><dd class="down loss"></dd></div><div><dt>At take profit</dt><dd class="up gain"></dd></div></dl></div>`,
  begins(at) {
    const stop = one(at, '.level.stop'),
      tag = one(stop, 'u'),
      loupe = one(at, '.loupe'),
      [seen, theirs, size] = [one<SVGSVGElement>(loupe, '.seen svg'), one(loupe, 'b'), one(loupe, 'span')],
      finger = one(at, '.pa-finger'),
      stood = one(at, '.was'),
      field = one(at, '.asks .size'),
      [loss, gain] = [one(at, '.loss'), one(at, '.gain')];
    let was = 0;
    return (t) => {
      const comes = soft(span(t, 0.9, 1.25)),
        takes = soft(span(t, 1.3, 1.5)),
        gone = soft(span(t, 6.1, 6.4)),
        pulled = heldAt(t);
      // What it may lose stands still and bright. All that doesn't answer for it steps back.
      at.style.setProperty('--back', String(1 - 0.66 * soft(span(t, 1.2, 1.8)) + 0.44 * soft(span(t, 6.2, 6.9))));
      at.style.setProperty('--held', String(soft(span(t, 1.2, 1.8))));
      finger.style.opacity = String(comes * (1 - gone));
      finger.style.scale = String(1.35 - 0.35 * takes + 0.35 * gone);
      // Where it was stays readable once it has left there.
      stood.style.opacity = String(soft(span(t, 6, 6.5)));
      loupe.style.opacity = String(takes * (1 - gone));
      loupe.style.scale = String(0.92 + 0.08 * takes);
      stop.classList.toggle('held', takes > 0.5 && gone < 0.5);
      if (pulled === was) return;
      was = pulled;
      const y = (yOf(pulled / 10) / 108) * 100,
        now = orderAt(pulled);
      stop.style.top = finger.style.top = `${y}%`;
      loupe.style.setProperty('--y', `${y}%`);
      seen.setAttribute('viewBox', `136 ${((y * 108) / 100 - 11).toFixed(2)} 62 22`);
      say(tag, price(pulled, 1));
      say(theirs, price(pulled, 1));
      say(size, now.size);
      say(field, now.size);
      say(loss, dollars(now.loss, true));
      say(gain, dollars(now.gain, true));
    };
  },
};

// ---------------------------------------------------------------- what moves more than it usually does

const SORTS = ['Most traded', 'Unusual', 'Up', 'Down', 'Your list'],
  KINDS = ['All', 'Coins', 'Shares', 'Indexes', 'Metals', 'Oil, gas'];
/** Written over what stands there. Only where another market stands now is something drawn anew. */
const lines = (at: HTMLElement, of: readonly Shown[], drawn: (m: Shown) => string): void => {
  const same = of.length === at.children.length && of.every((m, i) => (at.children[i] as HTMLElement).dataset['id'] === m.id);
  if (!same) at.innerHTML = of.map(drawn).join('');
  else
    of.forEach((m, i) => {
      const el = at.children[i]!,
        [is, by, mid] = [one(el, '.end b'), one(el, '.end small'), one(el, '.mid')],
        em = el.querySelector('em');
      say(is, m.price);
      say(by, m.move);
      by.className = wentOf(m);
      if (em) say(em, m.sub[1]);
      if (m.way && !mid.firstChild) at.replaceChild(document.createRange().createContextualFragment(drawn(m)), el);
    });
};
/** Puts the markets of this moment into the last picture. */
export function fills(at: HTMLElement, now: Today): void {
  say(one(at, '.rose'), `${now.rose} rose`);
  say(one(at, '.fell'), `, ${now.fell} fell`);
  one(at, '.under').innerHTML = now.under.map((words) => `<span>${words}</span>`).join('');
  [now.rose, now.fell].forEach((n, i) => ((one(at, '.breadth').children[i] as HTMLElement).style.flexGrow = String(n || 1)));
  lines(one(at, '.tiles'), now.tiles, tile);
  lines(one(at, '.by-busy'), now.busy, row);
  lines(one(at, '.by-odd'), now.odd, row);
  for (const el of at.querySelectorAll<HTMLElement>('.by-odd .pa-row')) el.classList.toggle('star', el.dataset['id'] === now.star);
}
const unusual: Scene = {
  title: 'Spot an unusual move',
  // They are true only now, and come with the markets.
  words: '',
  go: 'Open Markets',
  long: 6,
  drawn: `<div class="pa-markets"><header class="lead-in"><p>Markets in 24 hours</p><div class="lens"><span class="on">Day</span><span>Week</span><span>Month</span></div><strong><span class="rose"></span><i class="fell"></i></strong><p class="under"></p></header><div class="breadth"><i class="up"></i><i class="down"></i></div><div class="tiles"></div><div class="filter lens">${SORTS.map((s, i) => `<span>${s}${i === 1 ? '<i class="pa-finger"></i>' : ''}</span>`).join('')}</div><div class="groups">${KINDS.map((k, i) => `<span${i ? '' : ' class="on"'}>${k}</span>`).join('')}</div><div class="list"><div class="by-busy"></div><div class="by-odd"></div></div></div>`,
  begins(at) {
    const sorts = [...at.querySelectorAll<HTMLElement>('.filter > span')],
      finger = one(at, '.pa-finger'),
      [busy, odd] = [one(at, '.by-busy'), one(at, '.by-odd')];
    return (t) => {
      const chosen = t >= 1.7,
        star = odd.querySelector<HTMLElement>('.star'),
        at = (list: HTMLElement): number => [...list.children].findIndex((el) => (el as HTMLElement).dataset['id'] === star?.dataset['id']);
      sorts[1]!.classList.toggle('on', chosen);
      sorts[0]!.classList.toggle('on', !chosen);
      finger.style.opacity = String(soft(span(t, 0.9, 1.2)) * (1 - soft(span(t, 1.95, 2.25))));
      finger.style.scale = String(1.35 - 0.35 * soft(span(t, 1.45, 1.65)) + 0.35 * soft(span(t, 1.8, 2)));
      busy.style.opacity = String(1 - soft(span(t, 1.68, 1.86)));
      odd.style.setProperty('--rest', String(soft(span(t, 1.9, 2.4))));
      odd.style.setProperty('--dim', String(soft(span(t, 2.6, 3.1))));
      if (!star) return;
      // It comes from where it stood among the most traded, or from below them.
      const up = hand(span(t, 1.8, 2.6)),
        from = at(busy),
        way = (from < 0 ? busy.children.length : from) - at(odd);
      star.style.opacity = String(soft(span(t, 1.7, 1.85)));
      star.style.transform = up === 1 ? '' : `translateY(${((1 - up) * way * 100).toFixed(2)}%)`;
    };
  },
};

export const SCENES: readonly Scene[] = [account, order, unusual];
