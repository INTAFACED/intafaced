/** The answer as a picture: what was made, step by step, and under the same days every fee, each its own piece and in the shade of whoever got it. */
import { D } from './money.js';
import { h, s, put, draws, T, Dot, fade, nice, cash, day } from './kit.js';

const num = (v) => Number(D.say(v)),
  MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Hyperliquid is the quiet one, the apps come forward. */
export const SHADES = ['rgba(var(--t1),.92)', 'rgba(var(--t2),.58)', 'rgba(var(--t3),.5)', 'rgba(var(--t3),.38)'],
  VENUE = 'rgba(var(--t3),.27)';
export const shadeOf = (book) => {
  const apps = book.paid.filter((p) => p.app);
  return (name) => {
    const i = apps.findIndex((p) => p.name === name || p.app.address === name);
    return SHADES[Math.min(i < 0 ? 3 : i, 3)];
  };
};

export function Curve({ book, problem = null, lit = () => {}, pick = () => {}, still = false }) {
  const box = h('div.curve', { role: 'group', 'aria-label': 'What was made over time, and every fee' }),
    shade = shadeOf(book),
    days = [...book.days.values()],
    top = s('g'),
    over = s('g');
  let place = null,
    on = null,
    pinned = null;
  const again = draws(box, (w, H) => {
    const L = w < 500 ? 44 : 52,
      R = 14,
      feeH = Math.max(40, H * 0.27),
      yAxis = H - feeH - 17,
      all = [0, num(book.high?.v ?? 0n), num(book.low?.v ?? 0n), num(book.together)],
      hi = Math.max(...all),
      lo = Math.min(...all),
      room = Math.max(1, hi - lo);
    const X = (t) => L + ((t - book.from) / Math.max(1, book.to - book.from)) * (w - L - R),
      Y = (v) => 24 + (yAxis - 24 - (lo < 0 ? 22 : 13)) * (1 - (v - lo) / room),
      dw = (w - L - R) / ((book.to - book.from) / book.DAY),
      bw = Math.max(1.4, Math.min(13, dw * 0.66));
    place = { X, Y, w, H, yAxis, dw, bw, L, R };
    const path = [`M${X(book.from)} ${Y(0)}`];
    let was = Y(0);
    for (const p of book.points) {
      const y = Y(num(p.v));
      path.push(`H${X(p.t).toFixed(1)}`);
      if (y !== was) path.push(`V${y.toFixed(1)}`);
      was = y;
    }
    path.push(`H${X(book.to)}`);
    const line = path.join(''),
      [idU, gradU] = fade('rgb(var(--t2))', 0.17),
      [idD, gradD] = fade('rgb(var(--d))', 0, 0.2),
      zero = Y(0);
    const ticks = [
        ...nice(hi),
        ...(lo < 0
          ? nice(-lo)
              .slice(1)
              .map((v) => -v)
          : []),
      ].filter((v) => Math.abs(Y(v) - zero) > 15 || v === 0),
      months = [];
    const span = (book.to - book.from) / book.DAY;
    if (span > 45)
      for (let m = new Date(book.from); ;) {
        m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1));
        if (m >= book.to) break;
        months.push([+m, MONTHS[m.getUTCMonth()]]);
      }
    else
      for (
        let t = Math.ceil(book.from / book.DAY) * book.DAY, step = Math.max(1, Math.ceil(span / (w < 500 ? 5 : 10))) * book.DAY;
        t < book.to - book.DAY * 0.5;
        t += step
      )
        months.push([t, day(t)]);
    const most = days.reduce((m, d) => (d.venue + d.app > m ? d.venue + d.app : m), 1n),
      F = (v) => (feeH - 6) * (num(v) / num(most));
    const bars = days
      .filter((d) => d.fees.length)
      .map((d) => {
        const x = X(Math.max(book.from, Date.parse(d.date)) + book.DAY / 2) - bw / 2;
        let y = yAxis + 19;
        const g = s('g', { class: 'fee-day', 'data-day': d.date });
        for (const f of d.fees) {
          for (const [v, ink] of [
            [f.app, f.app ? shade(f.name) : null],
            [f.venue, VENUE],
          ])
            if (v) {
              const k = F(v);
              g.append(
                s('rect', {
                  x: x.toFixed(1),
                  y: y.toFixed(1),
                  width: bw.toFixed(1),
                  height: Math.max(0.6, k - (k > 2.5 ? 0.7 : 0)).toFixed(1),
                  fill: ink,
                }),
              );
              y += k;
            }
        }
        return g;
      });
    const label = (p, words, dy, cls) => {
      const x = X(p.t),
        y = Y(num(p.v)),
        end = x > w - 130 ? 'end' : x < L + 60 ? 'start' : 'middle';
      return [
        s('circle', { cx: x, cy: y, r: 2.6, fill: 'rgb(var(--t1))' }),
        T(x, y + dy, words, { 'text-anchor': end, class: cls ?? 'hi' }),
      ];
    };
    const endY = Y(num(book.together)),
      lastY = Y(num(book.sum)),
      near = book.high && Math.abs(X(book.high.t) - X(book.to)) < 14 && Math.abs(Y(num(book.high.v)) - endY) < 8;
    const gap = problem?.at ? X(Date.parse(problem.at)) : null,
      hx = book.high ? X(book.high.t) : -999,
      left = gap !== null && w >= 500 && gap - L > 150 && ((hx > gap - 20 && hx < gap + 190) || w - gap < 160);
    put(over);
    return [
      s(
        'defs',
        {},
        gradU,
        gradD,
        s('clipPath', { id: `${idU}c` }, s('rect', { x: 0, y: 0, width: w, height: zero })),
        s('clipPath', { id: `${idD}c` }, s('rect', { x: 0, y: zero, width: w, height: H })),
      ),
      ticks.map((v) => [
        s('line', {
          x1: L,
          x2: w - R,
          y1: Y(v),
          y2: Y(v),
          stroke: v === 0 ? 'rgba(var(--t3),.3)' : 'rgba(var(--t3),.11)',
          'stroke-dasharray': v === 0 ? null : '2 4',
        }),
        T(L - 9, Y(v) + 4, `${v < 0 ? '−' : ''}$${Math.abs(v).toLocaleString('en-US')}`, { 'text-anchor': 'end' }),
      ]),
      months.map(([t, m]) => [
        s('line', { x1: X(t), x2: X(t), y1: yAxis - 3, y2: yAxis + 1, stroke: 'rgba(var(--t3),.4)' }),
        T(X(t), yAxis + 13, m, { 'text-anchor': 'middle' }),
      ]),
      s('line', { x1: L, x2: w - R, y1: yAxis - 1, y2: yAxis - 1, stroke: 'rgba(var(--t3),.16)' }),
      book.points.length
        ? [
            s('path', { d: `${line}V${zero}H${X(book.from)}Z`, fill: `url(#${idU})`, 'clip-path': `url(#${idU}c)` }),
            s('path', { d: `${line}V${zero}H${X(book.from)}Z`, fill: 'rgba(var(--d),.13)', 'clip-path': `url(#${idD}c)` }),
            s('path', { d: line, class: 'way-up', 'clip-path': `url(#${idU}c)` }),
            s('path', { d: line, class: 'way-down', 'clip-path': `url(#${idD}c)` }),
          ]
        : null,
      book.high && num(book.high.v) > 0 && !near ? label(book.high, cash(book.high.v, 0), -9) : null,
      book.low && num(book.low.v) < 0 ? label(book.low, cash(book.low.v, 0), 17, 'lo') : null,
      book.open !== 0n
        ? [
            s('path', { d: `M${X(book.to)} ${lastY}V${endY}`, stroke: 'rgba(var(--t2),.75)', 'stroke-dasharray': '2 3', fill: 'none' }),
            w < 500 ? null : T(X(book.to) - 11, (lastY + endY) / 2 + 22, 'still open', { 'text-anchor': 'end' }),
          ]
        : null,
      Dot(X(book.to), endY),
      gap === null
        ? null
        : [
            s('line', { x1: gap, x2: gap, y1: 6, y2: H, stroke: 'rgb(var(--d))', 'stroke-dasharray': '3 3', opacity: 0.8 }),
            T(left ? gap - 7 : gap + 7, w < 500 ? yAxis - 8 : 15, 'here something is missing', {
              class: 'gap',
              'text-anchor': left ? 'end' : 'start',
            }),
          ],
      T(0, yAxis + 31, w < 500 ? 'fees' : 'every fee', { class: 'dim' }),
      T(0, yAxis + 45, `to ${cash(most, 0)}`, { class: 'dim' }),
      bars,
      over,
    ];
  });
  const mark = () => {
    const d = on ?? pinned;
    box.classList.toggle('lit', !!d);
    for (const g of box.querySelectorAll('.fee-day')) g.classList.toggle('on', g.dataset.day === d?.date);
    if (!d || !place) return put(over);
    const x = place.X(Math.max(book.from, Date.parse(d.date)) + book.DAY / 2),
      y = place.Y(num(d.after));
    put(over, s('line', { x1: x, x2: x, y1: 4, y2: place.H, stroke: 'rgba(var(--t2),.32)' }), Dot(x, y));
  };
  if (!still) {
    const at = (e) => {
      const b = box.getBoundingClientRect(),
        t = book.from + ((e.clientX - b.left - place.L) / (place.w - place.L - place.R)) * (book.to - book.from);
      return days.reduce(
        (a, d) => (Math.abs(Date.parse(d.date) + book.DAY / 2 - t) < Math.abs(Date.parse(a.date) + book.DAY / 2 - t) ? d : a),
        days[0],
      );
    };
    box.addEventListener('pointermove', (e) => {
      if (!place || !days.length) return;
      const d = at(e);
      if (d === on) return;
      on = d;
      mark();
      lit(d);
    });
    box.addEventListener('pointerleave', () => {
      on = null;
      mark();
      lit(pinned);
    });
    box.addEventListener('click', (e) => {
      const d = at(e);
      pinned = pinned === d ? null : d;
      mark();
      pick(pinned);
      lit(pinned);
    });
  }
  void again;
  void top;
  return {
    el: box,
    pin: (date) => {
      pinned = date ? (book.days.get(date) ?? null) : null;
      mark();
      lit(pinned);
    },
    light: (date) => {
      on = date ? (book.days.get(date) ?? null) : null;
      mark();
      lit(on ?? pinned);
    },
  };
}
