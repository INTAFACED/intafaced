/** Beside your broker: what a trade costs a member here and there, what a leader earns, and the pane that makes the link. */
import { climb } from './days.js';
import { Dot, Lens, Mark, T, W, cash, cost, draws, h, many, nice, nth, put, s } from './kit.js';
import { go } from './page.js';
import { person } from './person.js';
import { D, ONE, api, isPractice } from './service.js';
import { Can, Enter, Pane, Press, copy, linkFor, state } from './shared.js';

const COSTS = {
  BTC: {
    name: 'Bitcoin',
    io: 140,
    year: 11,
    there: { io: 35, year: 20 },
    foot: 'There: about what a broker takes, so put in yours. Here: taking the price, 0.045% for Hyperliquid and 0.025% app fee each way. Somebody who bought also pays funding: 11% a year at its usual base, and it moves every hour.',
  },
  GOLD: {
    name: 'Gold',
    io: 230,
    year: null,
    there: { io: 11, year: null },
    foot: 'There: about what a broker takes, so put in yours. Here: 0.090% for the exchange and 0.025% app fee each way. Nights are left out on both sides.',
  },
  NDX: {
    name: 'US Tech 100',
    io: 68,
    year: null,
    there: { io: 6.5, year: null },
    foot: 'There: about what a broker takes, so put in yours. Here: 0.009% for the exchange and 0.025% app fee each way. Nights are left out on both sides.',
  },
};
/** The leader's own income, before anything about what a member pays. */
const YOU = 'YOU',
  MONTHS = 12;
export function makeBeside() {
  let m = YOU,
    nights = 7;
  const there = Object.fromEntries(Object.entries(COSTS).map(([k, c]) => [k, { ...c.there, you: '' }]));
  const draw = h('div.draw', { tabindex: '0', role: 'slider', 'aria-label': 'Nights held', 'aria-valuemin': '0', 'aria-valuemax': '14' }),
    verdict = h('h3.verdict'),
    sub = h('p.dim', { style: 'margin:4px 0 10px;text-wrap:pretty' }),
    body = h('tbody'),
    foot = h('p.small.foot'),
    headline = h('strong'),
    under = h('p');
  const at = (side, n) => side.io + (side.year ? (100_000 * side.year * n) / 36_500 : 0),
    usd = (n) => cost(n.toFixed(6), 0),
    up = (n) => Math.ceil(Number(n.toFixed(6)));
  const N = (v) => {
    const x = Number(String(v).replace(/[$,\s]/g, ''));
    return Number.isFinite(x) && x >= 0 ? x : 0;
  };
  const cut = () => {
    const c = COSTS[m],
      t = there[m];
    for (let n = 0; n <= 60; n++) if (at(t, n) >= at(c, n)) return n;
    return null;
  };
  /** What their broker pays them. The number is only an example until they put in theirs. */
  const broker = { each: '300', monthly: false };
  /** The trading a leader expects, in the pane below. Whole numbers. Whoever opens a trade closes it again, and both cost the fee: that's the 2. */
  const size = { people: '100', each: '5000', times: '4' };
  /** What the app fee of a month brings: all of it, and the leader's part. Cut, never rounded up. */
  const month = () => {
    const traded = BigInt(size.people) * BigInt(size.each) * BigInt(size.times) * 2n * ONE,
      fee = (traded * 25n) / 100_000n;
    return { traded, fee, mine: (fee * BigInt(state.part)) / 100_000n };
  };
  /** Both incomes of the first `n` months, added up. */
  const income = (n) => {
    const once = D.of(broker.each || '0') * BigInt(size.people);
    return { there: once * BigInt(broker.monthly ? n : n > 0 ? 1 : 0), here: month().mine * BigInt(n) };
  };
  /** The first month in which this link has brought as much as the broker, or null within the year. */
  const even = () => {
    for (let n = 1; n <= MONTHS; n++) if (income(n).here >= income(n).there && income(n).here > 0n) return n;
    return null;
  };
  const drawIncome = (w, y) => {
    const L = 56,
      R = 12,
      top = 22,
      low = 22,
      all = Array.from({ length: MONTHS + 1 }, (_, n) => income(n)),
      num = (v) => Number(D.say(v)),
      end = all[MONTHS],
      max = Math.max(1, num(end.there), num(end.here)) * 1.1,
      X = (n) => L + ((w - L - R) * n) / MONTHS,
      Y = (v) => top + (y - top - low) * (1 - v / max),
      line = (side) =>
        all.reduce(
          (d, x, n) => (n ? `${d}H${X(n).toFixed(1)}V${Y(num(x[side])).toFixed(1)}` : `M${X(0)} ${Y(num(x[side])).toFixed(1)}`),
          '',
        ),
      hereY = Y(num(end.here)),
      thereY = Y(num(end.there)),
      // Two names on one line can't be read, so the lower one goes below its own.
      near = Math.abs(hereY - thereY) < 30;
    return [
      nice(max).map((v) => [
        s('line', { x1: L, x2: w - R, y1: Y(v), y2: Y(v), stroke: W.hair, 'stroke-dasharray': v ? '2 4' : null }),
        T(L - 9, Y(v) + 4, `$${many(String(v))}`, { 'text-anchor': 'end' }),
      ]),
      [1, 3, 6, 9, 12].map((n) => T(X(n - 0.5), y - 4, n === 1 ? 'month 1' : String(n), { 'text-anchor': 'middle' })),
      T(L, 9, 'What you’ve got in all, month by month'),
      s('path', { d: line('there'), stroke: 'rgba(var(--t3),.55)', 'stroke-width': 1.5, fill: 'none' }),
      s('path', { d: line('here'), stroke: W.line, 'stroke-width': 1.5, fill: 'none' }),
      T(X(MONTHS) - 4, thereY + (near && thereY > hereY ? 17 : -8), 'your broker', { 'text-anchor': 'end', style: 'fill:var(--w2)' }),
      T(X(MONTHS) - 4, hereY + (near && hereY >= thereY ? 17 : -8), 'this link', {
        'text-anchor': 'end',
        style: 'fill:var(--w1);font-weight:560',
      }),
      Dot(X(MONTHS), hereY),
    ];
  };
  const again = draws(draw, (w, y) => {
    if (m === YOU) return drawIncome(w, y);
    if (!COSTS[m].year) {
      const a = there[m].io,
        b = COSTS[m].io,
        most = Math.max(a, b, 1),
        H = Math.min(46, y * 0.16),
        mid = y / 2,
        bar = (at_, v, word, fill) => [
          T(0, at_ - 9, word, { style: 'fill:var(--w2)' }),
          s('rect', { x: 0, y: at_, width: Math.max(2, ((w - 78) * v) / most), height: H, rx: 3, fill }),
          T(((w - 78) * v) / most + 11, at_ + H / 2 + 5, cost(String(v), v % 1 ? 2 : 0), {
            style: 'fill:var(--w1);font-weight:600;font-size:14px',
          }),
        ];
      return [
        T(0, 9, 'What $100,000 costs your member, bought and sold'),
        bar(mid - H - 14, a, 'at your broker', 'rgba(var(--t2),.8)'),
        bar(mid + 34, b, 'here', 'rgba(var(--t3),.3)'),
      ];
    }
    const c = COSTS[m],
      t = there[m],
      L = 46,
      R = 12,
      top = 20,
      foot_ = 22,
      max = Math.max(at(c, 14), at(t, 14)) * 1.08,
      X = (n) => L + ((w - L - R) * n) / 14,
      Y = (v) => top + (y - top - foot_) * (1 - v / max),
      k = cut(),
      d = (side) => `M${X(0)} ${Y(at(side, 0))}L${X(14)} ${Y(at(side, 14))}`;
    const hereY = Y(at(c, 14)),
      thereY = Y(at(t, 14)),
      step = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((v) => max / v < 5) ?? 2000,
      tail = (side, better) => ({ 'text-anchor': 'end', style: `fill:${better ? 'var(--up)' : 'var(--w1)'};font-weight:560` });
    const rows = [];
    for (let v = 0; v < max; v += step)
      rows.push([
        s('line', { x1: L, x2: w - R, y1: Y(v), y2: Y(v), stroke: W.hair, 'stroke-dasharray': v ? '2 4' : null }),
        T(L - 9, Y(v) + 4, usd(v), { 'text-anchor': 'end' }),
      ]);
    const cross = c.year && k !== null && k > 0 && k <= 14,
      ek = cross ? (c.io - t.io) / ((100_000 * (t.year - c.year)) / 36_500) : 0;
    const near = Math.abs(hereY - thereY) < 18;
    return [
      rows,
      c.year
        ? [0, 2, 4, 6, 8, 10, 12, 14].map((n) =>
            n === 2 && w < 460 ? null : T(X(n), y - 4, n ? String(n) : 'same day', { 'text-anchor': n ? 'middle' : 'start' }),
          )
        : null,
      T(L, 9, 'What $100,000 costs your member, by nights held'),
      cross ? s('path', { d: `M${X(ek)} ${Y(at(c, ek))}L${X(14)} ${thereY}V${hereY}Z`, fill: 'rgba(var(--u),.1)' }) : null,
      s('path', { d: d(t), stroke: 'rgba(var(--t3),.55)', 'stroke-width': 1.5, fill: 'none' }),
      s('path', { d: d(c), stroke: cross || k === 0 ? 'rgb(var(--u))' : W.line, 'stroke-width': 1.5, fill: 'none' }),
      T(X(14) - 4, thereY - 9 - (near && thereY < hereY ? 6 : 0), 'at your broker', { 'text-anchor': 'end', style: 'fill:var(--w2)' }),
      T(X(14) - 4, hereY + 17, 'here', tail(c, cross)),
      cross
        ? [
            s('line', { x1: X(ek), x2: X(ek), y1: Y(at(c, ek)), y2: y - foot_, stroke: 'rgba(var(--u),.4)', 'stroke-dasharray': '2 3' }),
            ((aside) =>
              T(X(ek) + (aside ? -7 : 7), y - foot_ - 7, `cheaper here from the ${nth(k)} night`, {
                style: 'fill:var(--up)',
                'text-anchor': aside ? 'end' : 'start',
              }))(X(nights) > X(ek) && X(nights) < X(ek) + 178 && X(ek) - L > 178),
          ]
        : null,
      c.year
        ? [
            s('line', { x1: X(nights), x2: X(nights), y1: top - 4, y2: y - foot_, stroke: 'rgba(var(--t1),.5)' }),
            s('circle', { cx: X(nights), cy: Y(at(t, nights)), r: 3.5, fill: 'rgba(var(--t2),.9)' }),
            Dot(X(nights), Y(at(c, nights))),
          ]
        : null,
    ];
  });
  const cells = {},
    inp = (key, unit) => {
      const i = h('input', {
        value: String(there[m][key] ?? ''),
        inputmode: 'decimal',
        placeholder: 'yours',
        'aria-label': `At your broker: ${key}`,
        oninput: () => {
          there[m][key] = key === 'you' ? i.value : N(i.value);
          say();
        },
      });
      return h('span.field', null, unit === '$' ? '$' : null, i, unit === '%' ? '% a year' : null);
    };
  function rows() {
    if (m === YOU) {
      const paid = h('input', {
        value: many(broker.each),
        inputmode: 'decimal',
        placeholder: 'yours',
        'aria-label': 'What your broker pays you for each member, in dollars',
        oninput: () => {
          broker.each = /^\d{0,9}(\.\d{0,2})?/
            .exec(paid.value.replace(/[^\d.]/g, ''))[0]
            .replace(/^\./, '0.')
            .replace(/\.$/, '');
          say();
        },
      });
      for (const k of ['each', 'first', 'year', 'both']) cells[k] = [h('td'), h('td'), h('td')];
      put(
        body,
        h('tr', null, h('td', null, 'For each member'), h('td', null, h('span.field', null, '$', paid)), cells.each[2]),
        h(
          'tr',
          null,
          h('td', null, 'It’s paid'),
          h(
            'td',
            null,
            Lens(
              [
                [0, 'once'],
                [1, 'monthly'],
              ],
              broker.monthly ? 1 : 0,
              (v) => {
                broker.monthly = v === 1;
                say();
              },
              'How often your broker pays it',
            ),
          ),
          h('td', null, 'every month'),
        ),
        h('tr', null, h('td', null, 'First month'), cells.first[1], cells.first[2]),
        h('tr.all', null, h('td', null, 'In a year'), cells.year[1], cells.year[2]),
        h('tr', null, h('td', null, 'Both together'), h('td'), cells.both[2]),
      );
      return;
    }
    const c = COSTS[m];
    for (const k of ['night', 'all', 'here', 'you']) cells[k] = [h('td'), h('td'), h('td')];
    put(
      body,
      h('tr', null, h('td', null, 'Bought and sold'), h('td', null, inp('io', '$')), h('td', null, usd(c.io))),
      c.year
        ? [
            h('tr', null, h('td', null, 'A night, as a rate'), h('td', null, inp('year', '%')), h('td', null, `${c.year}% a year`)),
            h('tr', null, cells.night),
          ]
        : null,
      c.year ? h('tr.all', null, cells.all) : null,
      h('tr', null, h('td', null, 'You get, both ways'), h('td', null, inp('you', '$')), cells.you[2]),
    );
  }
  function sayIncome() {
    const year = income(MONTHS),
      first = income(1),
      is = even(),
      whole = (v) => cash(v, 0),
      each = BigInt(size.people) ? month().mine / BigInt(size.people) : 0n;
    put(cells.each[2], cash(each));
    put(cells.first[1], whole(first.there));
    put(cells.first[2], whole(first.here));
    put(cells.year[1], whole(year.there));
    put(cells.year[2], whole(year.here));
    put(cells.both[2], whole(year.there + year.here));
    if (!broker.each) {
      put(verdict, `This link would bring you ${whole(year.here)} in a year.`);
      put(sub, 'Put in what your broker pays you, and both stand side by side.');
    } else if (year.there > year.here) {
      put(verdict, `Your broker pays you more: ${whole(year.there)} against ${whole(year.here)} in a year.`);
      put(
        sub,
        broker.monthly
          ? 'So keep it. This link is for the crypto your members trade anyway, and it comes on top.'
          : 'So keep it. This link comes on top, for the crypto your members trade anyway, and it goes on for as long as they trade.',
      );
    } else {
      put(verdict, `This link brings you more: ${whole(year.here)} against ${whole(year.there)} in a year.`);
      put(
        sub,
        is > 1
          ? `From month ${is} on it has paid you more in all. Until then your broker is ahead.`
          : 'It’s ahead from the first month on.',
      );
    }
    put(
      foot,
      `An estimate and no promise. $300 is only an example, so put in what your broker really pays. Here: your ${state.part / 1000}% of the app fee, if your members trade as much as you set under “What do I earn?”.`,
    );
    draw.style.cursor = 'default';
    again();
  }
  function say() {
    put(
      headline,
      m === YOU ? 'What does your broker pay you per member?' : 'Keep your broker for gold. This is your crypto link beside it.',
    );
    put(
      under,
      m === YOU
        ? 'Keep it. This is your crypto link beside it, and here are both incomes.'
        : 'The exchange itself pays you, inside every trade. When a day is over, you see its count beside ours.',
    );
    if (m === YOU) return sayIncome();
    const c = COSTS[m],
      t = there[m],
      a = at(t, nights),
      b = at(c, nights),
      d = up(a) - up(b),
      k = cut(),
      n = nights === 0 ? 'closed the same day' : `held ${nights} night${nights > 1 ? 's' : ''}`;
    if (!c.year) {
      const x = t.io ? c.io / t.io : 0;
      put(
        verdict,
        x > 1.2 ? `Stay with your broker for ${m === 'GOLD' ? 'gold' : 'the US Tech 100'}.` : `${c.name} isn’t behind this link.`,
      );
      put(
        sub,
        x > 1.2
          ? `Here it would cost your member about ${x >= 10 ? Math.round(x) : x.toFixed(1)} times more, and this link doesn’t reach it either.`
          : 'It only reaches Hyperliquid’s own list: Bitcoin, Ethereum and other coins.',
      );
    } else if (d >= 0.5) {
      put(verdict, `Bitcoin ${n} costs your member ${usd(d)} less here.`);
      put(
        sub,
        k
          ? `From the ${nth(k)} night on. Closed before that, it’s cheaper where you are.`
          : 'With these numbers it’s cheaper here from the first minute.',
      );
    } else {
      put(verdict, d <= -0.5 ? `Stay with your broker for this one.` : 'Both cost the same.');
      put(sub, `Bitcoin ${n} costs your member ${usd(-d)} more here.${k ? ` From the ${nth(k)} night on that turns round.` : ''}`);
    }
    const mine = c === COSTS.BTC ? (50 * state.part) / 100_000 : 0,
      theirs = String(t.you).trim() ? N(t.you) : null;
    if (theirs !== null)
      sub.append(
        theirs > mine
          ? ` You’d get ${usd(theirs - mine)} less for it here.`
          : theirs < mine
            ? ` You’d get ${cash((mine - theirs).toFixed(6), 0)} more for it here.`
            : ' You’d get the same for it.',
      );
    if (theirs !== null && theirs > mine && d < 0.5 && c.year)
      put(verdict, 'Stay with your broker for this one. It’s better for both of you.');
    if (c.year) {
      put(cells.night[0], nights ? `${nights} night${nights > 1 ? 's' : ''}` : 'No night');
      put(cells.night[1], usd(a - t.io));
      put(cells.night[2], usd(b - c.io));
      put(cells.all[0], 'Your member pays');
      put(cells.all[1], usd(a));
      put(cells.all[2], h(d >= 0.5 ? 'span.up' : 'span', null, usd(b)));
      draw.setAttribute('aria-valuenow', nights);
    }
    put(cells.you[2], c === COSTS.BTC ? cash(D.say((D.of('50') * BigInt(state.part)) / 100_000n)) : h('span.cell-note', null, 'nothing'));
    put(foot, c.foot);
    draw.style.cursor = c.year ? '' : 'default';
    again();
  }
  const move = (e) => {
    if (!COSTS[m]?.year) return;
    const r = draw.getBoundingClientRect(),
      n = Math.max(0, Math.min(14, Math.round(((e.clientX - r.x - 46) / (r.width - 58)) * 14)));
    if (n !== nights) {
      nights = n;
      say();
    }
  };
  draw.addEventListener('pointerdown', (e) => {
    draw.setPointerCapture(e.pointerId);
    move(e);
  });
  draw.addEventListener('pointermove', (e) => (e.buttons || e.pointerType === 'mouse') && move(e));
  draw.addEventListener('keydown', (e) => {
    const x = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (x && COSTS[m]?.year) {
      nights = Math.max(0, Math.min(14, nights + x));
      say();
      e.preventDefault();
    }
  });
  const pick = Lens(
    [
      [YOU, 'You earn'],
      ['BTC', 'Bitcoin'],
      ['GOLD', 'Gold'],
      ['NDX', 'US Tech 100'],
    ],
    m,
    (v) => {
      m = v;
      rows();
      say();
    },
    'What is compared',
  );
  const costPane = h(
    'section.pane.cost',
    { 'data-pane': '' },
    h('div.c-head', null, h('div', null, headline, under), pick),
    h(
      'div.c-two',
      null,
      draw,
      h(
        'div',
        { style: 'align-self:center' },
        verdict,
        sub,
        h('table', null, h('thead', null, h('tr', null, h('th'), h('th', null, 'your broker'), h('th', null, 'here'))), body),
      ),
    ),
    foot,
  );

  // what do I earn
  const gets = h('span.fig'),
    volume = h('span.dim'),
    tube = h('div.tube', { 'aria-hidden': 'true' }, h('i'), h('i.three')),
    keys = h('div.keys'),
    pays = h('p.small', { style: 'margin-top:11px' });
  const field = (key, unit) => {
    const i = h('input', {
      value: many(size[key]),
      inputmode: 'numeric',
      'aria-label': key,
      oninput: () => {
        size[key] = String(Math.min(1e9, Math.floor(N(i.value))));
        earn();
        if (m === YOU) say();
      },
      onblur: () => {
        i.value = many(size[key]);
      },
    });
    return h('label.field', { style: `flex:${key === 'each' ? 1.35 : 1}` }, unit, i);
  };
  function earn() {
    const { traded: v, fee, mine } = month();
    put(gets, cash(mine, 0));
    put(volume, 'a month');
    tube.children[0].style.flexGrow = state.part / 1000;
    tube.children[1].style.flexGrow = 100 - state.part / 1000;
    put(
      keys,
      h('span', null, h('i'), 'You ', h('b', null, cash(mine, 0))),
      h('span', null, h('i.three'), 'INTAFACED ', h('b', null, cash(fee - mine, 0))),
    );
    put(
      pays,
      `${many(size.people)} × ${many(size.times)} × $${many(size.each)} × 2 = ${cash(v, 0)}. The app fee is 0.025% of it, ${cash(fee, 0)}, and ${state.part / 1000}% of that is yours. Hyperliquid’s own fee comes on top for your members. This pays you for trading, not for signing up.`,
    );
  }
  const partLens = Lens(
    [
      [60_000, '60%'],
      [70_000, '70%, if named'],
    ],
    state.part,
    (v) => {
      state.part = Number(v);
      earn();
      say();
    },
    'Your part',
  );
  const earnPane = Pane(
    '.earn',
    'What do I earn?',
    partLens,
    h(
      'div.body',
      { style: 'flex:1' },
      h('div.month', null, field('people'), h('span.dim', null, 'members')),
      h('div.month', { style: 'margin-top:-4px' }, field('times'), h('span.dim', null, 'trades a month of'), field('each', '$')),
      h('p.small.twice', null, 'Each is bought and sold again, and the fee is taken both times.'),
      h('div.gets', null, gets, volume),
      tube,
      keys,
      pays,
    ),
  );

  // is it really paid
  const mini = h('div.mini-draw'),
    sample = [2.1, 3.4, 1.2, 4.1, 2.2, 0.9, 3.6, 2.9, 1.1, 2.8].map((v, i) => ({ date: `2026-12-${10 + i}`, v }));
  const drawMini = draws(mini, climb({ days: sample, credited: 24.3, mini: true, slots: 10 }));
  const paidPane = Pane(
    '.paid',
    'Is it really paid?',
    'ten days, as an example',
    h(
      'div.body',
      null,
      mini,
      h(
        'ol',
        null,
        h(
          'li',
          null,
          Mark('chart'),
          h(
            'span',
            null,
            h('b', null, 'Each step is a day. '),
            'Hyperliquid pays your part inside every trade of it. INTAFACED never holds it.',
          ),
        ),
        h(
          'li',
          null,
          Mark('eye'),
          h('span', null, h('b', null, 'The dot is Hyperliquid’s own count '), 'of what it credited to you. On the line, it fits.'),
        ),
        h(
          'li',
          null,
          Mark('yes'),
          h(
            'span',
            null,
            h('b', null, 'When the day is over, both are compared '),
            'to the last decimal. If they differ, you read by how much.',
          ),
        ),
        h(
          'li',
          null,
          Mark('wallet'),
          h('span', null, h('b', null, 'It waits under your own address. '), 'You claim it at Hyperliquid yourself.'),
        ),
      ),
    ),
  );

  // what do my members see
  const seePane = Pane(
    '.see',
    'What do my members see?',
    null,
    h(
      'div.body',
      null,
      Can('Leader'),
      h('p.told', null, 'Before they join, they read who leads, who is paid, what it costs them and what you see of them.'),
    ),
  );

  // make the link
  const name = h('input', {
      placeholder: 'Night Shift',
      maxlength: '60',
      'aria-label': 'Name of your group',
    }),
    nameField = h('div.field.tall', null, name),
    known = h('input', { placeholder: '@nightshift', maxlength: '40', 'aria-label': 'Your name or handle, as your members know it' }),
    list = h('div'),
    err = h('div');
  const line = (a = '', p = '') =>
    list.append(
      h(
        'div.payout',
        null,
        h(
          'div.field',
          null,
          h('input', { value: a, placeholder: '0x… or empty: your wallet', spellcheck: 'false', 'aria-label': 'Payout address' }),
        ),
        h('div.field.right', null, h('input', { value: p, inputmode: 'decimal', 'aria-label': 'Part of the app fee in percent' }), '%'),
      ),
    );
  const share = (t) => {
    const x = /^(\d{1,3})(?:\.(\d{1,3}))?$/.exec(t.trim());
    if (!x) throw new Error(`“${t}” is not a percentage with at most 3 decimals.`);
    return Number(D.say(D.of(t.trim()) * 1000n));
  };
  line('', '60');
  const alone = list.querySelector('input[inputmode]');
  let touched = false;
  alone.addEventListener('input', () => {
    touched = true;
  });
  const ready = () => {
    if (name.value.trim()) return void nameField.classList.remove('wrong');
    name.focus();
    nameField.classList.add('wrong');
    throw new Error('Give your group a name first. Your members see it.');
  };
  const make = h('div');
  const doors = () =>
    put(
      make,
      Enter(
        'Make the link',
        'leader',
        async () => {
          ready();
          const me = await api('GET', '/v1/me');
          if (!touched && me.leaderPart) alone.value = me.leaderPart.sharePercent.slice(0, -1);
          // Without an address the leader's own wallet is paid.
          const recipients = [...list.children]
            .map((r) => [...r.querySelectorAll('input')].map((i) => i.value.trim()))
            .filter(([a, p], i) => a || (i === 0 && p))
            .map(([a, p]) => ({ address: a || person.wallet.address, share: share(p) }));
          const desk = await api('POST', '/v1/desks', {
            name: name.value.trim(),
            ...(known.value.trim() ? { ledBy: known.value.trim() } : {}),
            recipients,
          });
          state.desk = desk.id;
          state.day = null;
          name.value = '';
          await go('group');
          copy(linkFor(desk), 'Your link is ready, and it’s copied.');
        },
        err,
      ),
    );
  const makePane = Pane(
    '.link-make',
    'Make your link',
    null,
    h(
      'div.body',
      null,
      h('div.group', null, h('label', null, 'Name of your group, as your members see it'), nameField),
      h('div.group', null, h('label', null, 'Your name or handle, as they know you'), h('div.field', null, known)),
      h(
        'div.group',
        { style: 'margin-bottom:9px' },
        h('label', null, 'Who is paid, and which part of the app fee'),
        list,
        h(
          'div',
          { style: 'display:flex;gap:6px;margin-top:8px' },
          Press('Add an address', () => list.children.length < 5 && line()),
          h('span.small', { style: 'align-self:center' }, 'Up to 5. The exchange pays each one.'),
        ),
      ),
      h(
        'p.small',
        { style: 'margin-bottom:13px' },
        `Best is a payout address that you use for nothing else. Then only INTAFACED pays it, and “Matched” proves every single trade.${isPractice() ? '' : ' Send a small amount to it at Hyperliquid first: only an address that exists there can be paid.'}`,
      ),
      make,
    ),
  );
  // Enter in any of its fields is the press.
  makePane.addEventListener('keydown', (e) => e.key === 'Enter' && e.target.tagName === 'INPUT' && make.querySelector('.main-do')?.click());
  const needPane = Pane(
    '.need',
    'What it takes them',
    null,
    h(
      'div.list',
      { style: 'padding:0 18px 12px' },
      [
        ['tap', 'To join: your link', 'They open it, read who is paid and what it costs, and sign the fee once.'],
        ['wallet', 'To trade: money at Hyperliquid', 'A wallet that only they hold, and dollars in it there. This is the slow part.'],
        ['nope', 'What you can’t do', 'Touch their money, trade in their name, raise the fee or see their single trades.'],
        [
          'yes',
          'Your part is written into the link',
          'Only you can change it, and each member has to say yes. You give out up to 60%. INTAFACED names eight early leaders itself: they give out up to 70% for a year.',
        ],
      ].map(([k, b, t]) => h('div.item', null, Mark(k), h('span', null, h('b', null, b), h('small', null, t)))),
    ),
  );
  rows();
  earn();
  say();
  return {
    el: h('main.compare', null, costPane, earnPane, paidPane, h('div.make', null, makePane, needPane, seePane)),
    show: () => {
      partLens.choose(state.part);
      earn();
      say();
      drawMini();
      doors();
    },
    name,
  };
}
