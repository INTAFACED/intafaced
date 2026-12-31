/** What a leader sees of the days: the two drawings, the words at a day that did not fit, and the file. Closed days only; it is never handed a trade. */
import { D, exchange } from './service.js';
import { T, W, Dot, cash, commas, clock, day, fade, nice, rough, s } from './kit.js';

const num = (v) => Number(D.say(typeof v === 'bigint' ? v : D.of(v)));
const nr = (date) => Number(date.slice(8));

/** What went wrong on a day, in two short lines for the bar itself, and how much of the bar it was. `first` is the first count of a day that was closed again. Null: nothing did. */
export function wrong(v, first) {
  const off = (x) => x.recipients.reduce((a, r) => a + (r.difference === null ? 0n : D.of(r.difference)), 0n);
  if (v.result === 'mismatch') {
    const d = off(v),
      a = cash(d < 0n ? -d : d);
    return d < 0n
      ? { much: num(-d), kind: 'missing', line: `${a} is missing`, after: 'it hasn’t come yet' }
      : { much: num(d), kind: 'more', line: `${a} more than your trades`, after: 'nobody has explained it yet' };
  }
  if (v.result === 'fee_missing')
    return { much: 0, kind: 'fee', line: 'An order went without the fee', after: 'open the day to read more' };
  if (v.result === 'not_checkable')
    return { much: 0, kind: 'unread', line: `${exchange(true)} couldn’t be read`, after: 'so nothing is proved here' };
  const again = v.versions.at(-1);
  if (first && first.result === 'mismatch' && again.version > 1) {
    // Only about how much: this is what one single trade brought.
    const d = off(first),
      a = rough(D.say(d < 0n ? -d : d));
    return {
      much: num(d < 0n ? -d : d),
      kind: 'late',
      line: `${a[0] === '$' ? `About ${a}` : 'Under $1'} was missing at first`,
      after: `it came on ${day(again.closedAt)}`,
    };
  }
  return null;
}

/** Every step is one closed day. The dot is what the exchange says it has credited until then: on the line, it fits. `soon` is about what today brings, drawn as not counted yet. */
export function climb({ days, base = 0, credited = null, said = '', soon = null, light = null, mini = false, slots = days.length + 1 }) {
  return (w, y) => {
    const L = mini ? 0 : 46,
      R = mini ? 8 : 10,
      top = mini ? 8 : 26,
      foot = mini ? 4 : 20,
      H = y - top - foot,
      step = (w - L - R) / slots,
      total = days.reduce((a, k) => a + k.v, base),
      max = Math.max(total + (soon ?? 0), 0.01) * 1.1,
      X = (i) => L + step * i,
      Y = (v) => top + H * (1 - v / max);
    const rise = [];
    let v = base,
      d = `M${X(0).toFixed(1)} ${Y(v).toFixed(1)}`;
    days.forEach((k, i) => {
      const x = X(i + 1);
      d += `H${x.toFixed(1)}V${Y(v + k.v).toFixed(1)}`;
      rise.push([k, x, Y(v), Y(v + k.v)]);
      v += k.v;
    });
    const end = X(days.length),
      [id, grad] = fade('rgb(var(--t3))', mini ? 0.16 : 0.2),
      every = Math.max(1, Math.ceil(days.length / 7)),
      at = rise.find(([k]) => k.date === light),
      left = end > w * 0.5;
    const rows = mini
      ? []
      : nice(max).map((r) => [
          s('line', { x1: L, x2: w - R, y1: Y(r), y2: Y(r), stroke: W.hair, 'stroke-dasharray': r ? '2 4' : null }),
          T(L - 9, Y(r) + 4, `$${r % 1 ? r.toFixed(2) : commas(String(r))}`, { 'text-anchor': 'end' }),
        ]);
    return [
      s('defs', null, grad),
      rows,
      mini
        ? null
        : days.map((k, i) =>
            (days.length - 1 - i) % every
              ? null
              : T(X(i + 1), y - 4, i < every || nr(k.date) <= every ? day(k.date) : String(nr(k.date)), {
                  'text-anchor': 'middle',
                  style: k.date === light ? 'fill:var(--w1)' : null,
                }),
          ),
      at ? s('rect', { x: at[1] - step, y: top - 6, width: step, height: y - foot - top + 6, fill: 'rgba(var(--t3),.07)' }) : null,
      s('path', { d: `${d}V${Y(0)}H${X(0)}Z`, fill: `url(#${id})` }),
      s('path', { d, fill: 'none', stroke: W.line, 'stroke-width': 1.5, 'stroke-linejoin': 'round' }),
      soon
        ? s('path', {
            d: `M${end} ${Y(v)}H${X(days.length + 1) - 1}V${Y(v + soon)}`,
            fill: 'none',
            stroke: 'rgba(var(--t2),.62)',
            'stroke-width': 1.5,
            'stroke-dasharray': '3 3',
          })
        : null,
      at ? s('line', { x1: at[1], x2: at[1], y1: at[2], y2: at[3], stroke: '#fff', 'stroke-width': 3.5, 'stroke-linecap': 'round' }) : null,
      credited === null
        ? null
        : [
            Dot(end, Y(credited)),
            mini || !said
              ? null
              : T(end + (left ? -13 : 13), Y(credited) - (left ? 6 : 12), said, {
                  'text-anchor': left ? 'end' : 'start',
                  style: 'fill:var(--w1);font-weight:540',
                }),
          ],
    ];
  };
}

/** When the first day is counted, about an hour after its midnight UTC. `from`: a moment on that day. */
export const firstCount = (from) => from - (from % 86_400_000) + 86_400_000 + 3_600_000;

/**
 * The first day, when nothing is counted yet: how far it is, and when the first amount stands here. `from` is when the link was made, or
 * midnight UTC if nobody traded on that day.
 */
export function firstDay({ from, now }) {
  return (w, y) => {
    const DAY = 86_400_000,
      ends = from - (from % DAY) + DAY,
      counted = firstCount(from),
      X = (t) => ((w - 12) * (t - from)) / (counted - from) + 6,
      line = Math.min(y - 44, Math.max(74, y * 0.52)),
      at = X(Math.min(now, counted)),
      // In a low window the title stands as high as the words above the line. Those begin beside it, or stay away.
      free = line < 46 ? 74 : 0,
      // Where "the day ends" would meet "now", that one says enough by itself.
      said = w > 420 && X(ends) - 100 > free && Math.abs(X(ends) - 50 - at) > 80,
      left = Math.max(0, counted - now),
      hours = Math.floor(left / 3_600_000),
      wait = hours ? `in ${hours} hour${hours > 1 ? 's' : ''}` : 'within the hour';
    const mark = (t, name, when, anchor, on) => [
      s('circle', { cx: X(t), cy: line, r: 3.2, fill: on ? 'rgba(var(--t1),.95)' : 'rgb(var(--g1))', stroke: 'rgba(var(--t2),.7)' }),
      T(X(t) + (anchor === 'start' ? -4 : 4), line + 22, name, { 'text-anchor': anchor, style: 'fill:var(--w2)' }),
      T(X(t) + (anchor === 'start' ? -4 : 4), line + 37, when, { 'text-anchor': anchor }),
    ];
    return [
      T(0, 9, 'Your first day'),
      s('line', { x1: 6, x2: X(counted), y1: line, y2: line, stroke: 'rgba(var(--t3),.28)', 'stroke-width': 1.5 }),
      s('line', { x1: 6, x2: at, y1: line, y2: line, stroke: W.line, 'stroke-width': 1.5 }),
      mark(from, from % DAY ? 'link made' : 'the day began', clock(from), 'start', true),
      s('circle', { cx: X(ends), cy: line, r: 2.6, fill: 'rgb(var(--g1))', stroke: 'rgba(var(--t2),.7)' }),
      said ? T(X(ends) + 4, line - 14, `the day ends ${clock(ends)}`, { 'text-anchor': 'end' }) : null,
      mark(counted, 'counted, to the last decimal', `about ${clock(counted)}, ${wait}`, 'end', false),
      Dot(at, line),
      free && at - 14 < free
        ? null
        : T(Math.max(4, Math.min(at, w - 14)), line - 16, 'now', {
            'text-anchor': at < 20 ? 'start' : 'middle',
            style: 'fill:var(--w1);font-weight:540',
          }),
    ];
  };
}

/** One bar for each closed day, and an open place for today, unless today is closed already: then `now` is null. A day that did not fit says why where it stands. `days`: { date, v, result, wrong }. */
export function bars({ days, now: open, on, pick, hover = () => {}, slots = Math.max(9, days.length + 1) }) {
  return (w, y) => {
    const top = 58,
      foot = 36,
      base = y - foot,
      now = open ?? { date: days.at(-1).date, about: null },
      max = Math.max(0.01, now.about ?? 0, ...days.map((d) => d.v)),
      step = w / slots,
      k = Math.min(26, step * 0.62),
      X = (i) => step * (i + 0.5),
      H = (v) => ((base - top) * v) / max,
      most = days.reduce((a, d) => (d.v > (a?.v ?? 0) ? d : a), null);
    const under = (i, date, lit, dot) => [
      T(X(i), y - 21, String(nr(date)), { 'text-anchor': 'middle', style: lit ? 'fill:var(--w1);font-weight:560' : '' }),
      dot,
    ];
    const of = (d, i) => {
      const x = X(i),
        lit = d.date === on,
        b = Math.max(d.v ? 1.5 : 0, H(d.v)),
        f = d.wrong,
        part = f && f.much ? Math.min(Math.max(3, H(f.much)), Math.max(3, b - 2)) : 0,
        hollow = f?.kind === 'missing',
        solid = b - (f?.kind === 'more' ? 0 : part),
        bad = d.result !== 'matched';
      return s(
        'g',
        { class: `bar-of${lit ? ' on' : ''}`, onclick: () => pick(d.date), onpointerenter: () => hover(d.date) },
        s('rect', { class: 'hit', x: x - step / 2, y: 0, width: step, height: y }),
        s('rect', { class: 'b', x: x - k / 2, y: base - solid, width: k, height: Math.max(0, solid), rx: 1.5 }),
        part
          ? s('rect', {
              x: x - k / 2 + (hollow ? 0.6 : 0),
              y: base - solid - part - 1 + (hollow ? 0.6 : 0),
              width: k - (hollow ? 1.2 : 0),
              height: Math.max(1.5, part - (hollow ? 1.2 : 0)),
              rx: 1.5,
              fill: hollow ? 'none' : 'rgba(var(--d),.8)',
              stroke: hollow ? 'rgb(var(--d))' : null,
              'stroke-width': hollow ? 1.2 : null,
              'stroke-dasharray': hollow ? '3 2' : null,
            })
          : null,
        f
          ? null
          : lit || (d === most && !days.some((q, j) => q.wrong && Math.abs(j - i) < (step < 34 ? 5 : 2)))
            ? T(x, base - b - 6, cash(D.of(String(d.exact)), d.v < 10 ? 2 : 0), {
                'text-anchor': 'middle',
                style: lit ? 'fill:var(--w1)' : '',
              })
            : null,
        under(i, d.date, lit, s('circle', { cx: x, cy: y - 8, r: 3, fill: bad ? 'rgb(var(--d))' : 'rgba(var(--t1),.9)' })),
      );
    };
    /** The reason stands above its bar, with a hair down to it, clear of the neighbours. */
    const why = (d, i) => {
      const f = d.wrong,
        x = X(i),
        half = Math.max(f.line.length, f.after.length) * 3.1,
        at = Math.max(half, Math.min(w - half, x)),
        down = base - Math.max(1.5, H(d.v)) - (f.kind === 'more' ? Math.max(3, H(f.much)) : 0) - 5;
      return s(
        'g',
        { class: 'why', onclick: () => pick(d.date) },
        T(at, 28, f.line, { 'text-anchor': 'middle', style: 'fill:var(--w1);font-weight:540' }),
        T(at, 42, f.after, { 'text-anchor': 'middle', style: 'fill:var(--w2)' }),
        down > 52 ? s('line', { x1: x, x2: x, y1: 48, y2: down, stroke: 'rgba(var(--d),.7)' }) : null,
      );
    };
    const last = days.reduce((a, d, i) => (d.wrong ? i : a), -1),
      n = open ? days.length : days.length - 1,
      x = X(n),
      lit = on === now.date,
      h = now.about ? Math.max(3, H(now.about)) : 0;
    return [
      T(0, 9, days.length ? `Each day, held against ${exchange()}` : 'Each day stands here once it’s over'),
      s('line', { x1: 0, x2: w, y1: base, y2: base, stroke: W.dim }),
      days.map(of),
      last >= 0 ? why(days[last], last) : null,
      open &&
        s(
          'g',
          { class: 'bar-of', onclick: () => pick(now.date) },
          s('rect', { class: 'hit', x: x - step / 2, y: 0, width: step, height: y }),
          h
            ? s('rect', {
                x: x - k / 2 + 0.6,
                y: base - h,
                width: k - 1.2,
                height: h,
                rx: 1.5,
                fill: lit ? 'rgba(var(--t2),.2)' : 'none',
                stroke: 'rgba(var(--t2),.7)',
                'stroke-dasharray': '3 3',
              })
            : null,
          h ? T(x, base - h - 6, cash(String(now.about), 0), { 'text-anchor': 'middle', style: lit ? 'fill:var(--w1)' : '' }) : null,
          under(n, now.date, lit, s('circle', { cx: x, cy: y - 8, r: 2.6, fill: 'none', stroke: 'rgba(var(--t2),.7)' })),
        ),
      // The days to come: a group in its first week sees the week ahead, not a hole.
      Array.from({ length: slots - n - 1 }, (_, i) =>
        T(X(n + 1 + i), y - 21, String(new Date(Date.parse(now.date) + (i + 1) * 86_400_000).getUTCDate()), {
          'text-anchor': 'middle',
          style: 'fill:var(--w4)',
        }),
      ),
    ];
  };
}

/** The file a leader keeps: one line for each closed day and each address that was paid. Nothing about anybody else is in it, because nothing about anybody else gets here. */
export function fileOf(days) {
  const q = (x) => (/[",\n]/.test(x) ? `"${x.replaceAll('"', '""')}"` : x);
  return [
    [
      'day',
      'paid_to',
      'trades_add_up_to_usdc',
      'of_it_from_made_up_people_usdc',
      'hyperliquid_credited_usdc',
      'difference_usdc',
      'result',
      'closed_at_utc',
      'in_words',
    ],
    ...days.flatMap((v) =>
      v.recipients.map((r) => [
        v.period,
        r.address,
        r.earned,
        r.madeUp,
        r.credited ?? '',
        r.difference ?? '',
        r.result,
        v.versions.at(-1).closedAt,
        [r.words, r.next].filter(Boolean).join(' '),
      ]),
    ),
  ]
    .map((x) => x.map((k) => q(String(k))).join(','))
    .join('\n');
}
