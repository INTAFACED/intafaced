import { bookOf, of } from './book.js';
import { Curve, shadeOf, VENUE } from './curve.js';
import { h, put, cash, exact, figure, many, short, day, Mark, Coin, Lens } from './kit.js';
import { D } from './money.js';
import { lines, show, title } from './page.js';
import { remove } from './remove.js';
import { api } from './service.js';
import {
  Act,
  atTime,
  copy,
  DAY,
  EXAMPLE,
  example,
  followed,
  here,
  mayDelete,
  mine,
  minus,
  NAMES,
  pace,
  Pane,
  Press,
  save,
  some,
} from './shared.js';
import { start } from './start.js';

/** Page by page. Of a very long one the first 20,000 rows are drawn; the file has them all. */
async function allRows(id) {
  if (id === EXAMPLE) return (await example()).events;
  const rows = [];
  let next = '0';
  for (let i = 0; next !== null && i < 40; i++) {
    const page = await api('GET', `/v1/records/${id}/events?cursor=${next}`);
    rows.push(...page.events);
    next = page.next;
  }
  return rows;
}
const KIND = {
  deposit: 'Paid in',
  withdrawal: 'Paid out',
  transfer_in: 'Got',
  transfer_out: 'Sent',
  internal: 'Moved',
  to_vault: 'Into a vault',
  from_vault: 'Back from a vault',
  to_staking: 'Into staking',
  from_staking: 'Back from staking',
  reward: 'Given by Hyperliquid',
  opening: 'There at the start',
  other: 'Other',
};

export async function render(record, fresh = false) {
  if (record.state === 'failed') return void start({ value: record.address, words: record.failure.says });
  const opened = here.turn,
    rows = await allRows(record.id);
  if (opened !== here.turn) return;
  const x = record.result,
    signed = x.files.length > 0,
    book = bookOf(x, rows),
    own = mine.key(record.id) !== null,
    byLink = !own && mayDelete(record),
    shade = shadeOf(book),
    isTest = signed && x.files[0].keyId.startsWith('TEST-'),
    stamp = () => (signed ? null : h('em.not-signed', null, 'NOT SIGNED'));
  lines(record);
  title(fresh && own ? 'Your record is ready' : `${short(record.address)}, trader’s record`);

  // --- the answer
  const first = `${day(x.from)}${x.from.slice(0, 4) === x.to.slice(0, 4) ? '' : ` ${x.from.slice(0, 4)}`} to ${day(x.to)} ${x.to.slice(0, 4)}`,
    read = h('p.read'),
    lost = book.together < 0n;
  const trades = rows.filter((r) => r.type === 'trade' && r.side).length,
    plain = [h('span', null, first), h('span', null, some(trades, 'trade')), h('span', null, `${cash(of(x.totals.traded), 0)} traded`)];
  const tell = (d) =>
    put(
      read,
      d
        ? [
            h('b', null, day(d.date)),
            d.trades ? h('span', null, some(d.trades, 'trade')) : null,
            h(
              'span',
              null,
              d.made < 0n ? 'lost ' : 'made ',
              h(`b${d.made < 0n ? '.down' : '.up'}`, null, cash(d.made < 0n ? -d.made : d.made)),
            ),
            d.venue ? h('span', null, 'to Hyperliquid ', h('b', null, exact(d.venue))) : null,
            [...d.fees.reduce((m, f) => (f.app ? m.set(f.name, (m.get(f.name) ?? 0n) + f.app) : m), new Map())].map(([n, v]) =>
              h('span', null, `to ${n} `, h('b', null, exact(v))),
            ),
            d.moves ? h('span', null, 'money moved') : null,
          ]
        : plain,
    );
  const curve = Curve({ book, problem: x.problem, lit: tell, pick: (d) => list.day(d?.date ?? null) });
  tell(null);
  const says = (re) => x.statement.find((p) => re.test(p)) ?? null,
    later = says(/^This file starts on/),
    coins = book.hasPerps ? says(/^The result of perps doesn.t include/) : null;
  const Fig = (name, value, small) => h('div.side-fig', null, h('span', null, name), h('b', null, value), h('small', null, small)),
    usdc = x.totals.accounts[0];
  const part = book.before > 0n ? (book.perpFees * 100n) / book.before : null;
  const hero = Pane(
    '.hero.answer',
    null,
    null,
    h(
      'div.h-head',
      null,
      h(
        'div',
        null,
        h('h1', null, book.hasPerps ? `${own ? 'You' : 'This address'} ${lost ? 'lost' : 'made'}` : 'In the account at the end', stamp()),
        h(
          `strong.fig${book.hasPerps && lost ? '.down' : ''}`,
          null,
          figure(book.hasPerps ? (lost ? -book.together : book.together) : of(usdc.end)),
        ),
        read,
      ),
      book.hasPerps &&
        Fig(book.before < 0n ? 'Lost before fees' : 'Before fees', exact(book.before < 0n ? -book.before : book.before), 'on perps'),
      Fig(
        book.hasPerps ? 'Fees on perps' : 'Paid in fees',
        exact(book.hasPerps ? book.perpFees : book.fees),
        part === null
          ? 'in all'
          : book.together < 0n
            ? `more than ${own ? 'you' : 'it'} had made`
            : `${part}% of what ${own ? 'you' : 'it'} made`,
      ),
      book.hasPerps &&
        Fig(signed ? 'In the account' : 'By Hyperliquid’s count', exact(usdc.end), `on ${day(Date.parse(x.to) - DAY)}, in dollars`),
    ),
    later || coins ? h('div.reads', null, later ? h('p', null, later) : null, coins ? h('p', null, coins) : null) : null,
    curve.el,
  );

  // --- to whom
  const apps = book.paid.filter((p) => p.app).reduce((n, p) => n + p.amount, 0n),
    venue = book.paid.find((p) => p.name === 'Hyperliquid')?.amount ?? 0n,
    times = venue > 0n ? (apps * 10n) / venue : 0n,
    c = x.comparison,
    inCoins = x.tables.find((t) => t.title.startsWith('All fees'))?.note;
  const ink = (p) => (p.app ? shade(p.app.name ?? p.app.address) : p.name === 'Hyperliquid' ? VENUE : 'rgba(var(--t3),.16)');
  const whom = Pane(
    '.whom',
    own ? 'To whom you paid it' : 'To whom it was paid',
    stamp(),
    h(
      'div.body',
      null,
      book.paid.length
        ? [
            times >= 12n
              ? h(
                  'p.head',
                  null,
                  `${book.paid.filter((p) => p.app).length > 1 ? 'The apps' : 'The app'} took ${times % 10n ? `${times / 10n}.${times % 10n}` : times / 10n} times what Hyperliquid did.`,
                )
              : null,
            h(
              'div.tube',
              null,
              book.paid.map((p) => h('i', { style: `flex-grow:${Number(D.say(p.amount)).toFixed(4)};background:${ink(p)}` })),
            ),
            h(
              'div.payees',
              null,
              book.paid.map((p) =>
                h(
                  'div.kv',
                  { title: p.app?.address ?? '' },
                  h('span', null, h('i.sw', { style: `background:${ink(p)}` }), p.name, h('small', null, p.what)),
                  h('b', null, exact(p.amount)),
                ),
              ),
              h(
                'div.kv.sum',
                null,
                h(
                  'span',
                  null,
                  'All of it',
                  book.hasPerps && book.perpFees !== book.fees ? h('small', null, `${cash(book.perpFees)} of it on perps`) : null,
                ),
                h('b', null, exact(book.fees)),
              ),
            ),
          ]
        : h('p.said', null, 'No fee in dollars was taken.'),
      inCoins ? h('p.small', null, inCoins) : null,
      h(`p.small.with-us${c.state === 'ready' ? '.is' : ''}`, null, c.says),
    ),
  );

  // --- the file
  const err = h('div'),
    path = (f) =>
      record.id === EXAMPLE ? `/example/signed.${f}` : `/v1/records/${record.id}/${signed ? 'file' : 'unsigned-overview'}?format=${f}`;
  const note = () =>
    copy(
      `Attached is my trader's record from Hyperliquid, ${first}. You can check that nobody has changed it: open ${location.origin}/#check and drop the file there.${isTest ? ' It is signed with a test key for now, so it proves nothing yet.' : ''}`,
      'The note is copied. Attach the file to it.',
    );
  const file = Pane(
    `.file${signed ? (isTest ? '.test-key' : '') : '.unsigned'}`,
    signed ? 'The file' : 'No signed file',
    signed ? h('span.dim', null, `${many(x.events)} rows`) : null,
    h(
      'div.body',
      null,
      signed
        ? h(`div.seal${isTest ? '.test' : ''}`, null, Mark(isTest ? 'warn' : 'seal'), h('p', null, x.signedBy))
        : h('div.seal.test', null, Mark('warn'), h('p', null, 'NOT SIGNED. This is an overview, and not for a bank or a tax office.')),
      signed
        ? h('p.said', null, x.says)
        : [
            h('p.said.why', null, x.says.replace(/^NOT SIGNED\. /, '')),
            x.problem?.at
              ? h('p.small', null, `First seen on ${atTime(x.problem.at)}${x.problem.market ? `, in ${x.problem.market}` : ''}.`)
              : null,
            h('p.small', null, x.noFile.says),
          ],
      h(
        'div.acts',
        null,
        Act(
          signed ? [Mark('save'), 'Save the PDF'] : [Mark('save'), 'Overview, not signed, PDF'],
          () => save(path('pdf')),
          err,
          signed ? '.main-do.slim' : '.press.quiet',
        ),
        Act(signed ? 'CSV' : 'Overview, not signed, CSV', () => save(path('csv')), err, signed ? '.main-do.slim.second' : '.press.quiet'),
      ),
      err,
      signed
        ? h(
            'p.small',
            null,
            byLink
              ? 'Give a bank the file, not the link: whoever has the link can open this record and delete it. '
              : 'Give a bank the file, not the link: only the file is signed. ',
            Press('Copy a note for the bank', note, '.text'),
          )
        : null,
      record.followedSince ? h('p.small', null, followed(record)) : null,
      record.id === EXAMPLE
        ? h('div.keep', null, h('p.small', null, 'An example. Everybody sees the same one, and it stays.'))
        : h(
            'div.keep',
            null,
            h(
              'p.small',
              null,
              pace.keepDays
                ? `Deleted by itself once nobody has opened it for ${some(pace.keepDays, 'day')}. `
                : 'Kept until it is deleted. ',
              own
                ? [
                    'Only this browser can delete it sooner. ',
                    Press(
                      'Copy a link that can, too',
                      () =>
                        copy(
                          `${location.origin}/#${record.id}.${mine.key(record.id)}`,
                          'The link is copied. It can also delete the record, so keep it to yourself.',
                        ),
                      '.text',
                    ),
                  ]
                : byLink
                  ? null
                  : 'Whoever has only its link can read it, but not delete it.',
            ),
            own || byLink ? Press('Delete this', () => remove(record), '.press.quiet.down') : null,
          ),
    ),
  );

  // --- what it rests on
  const OUT = { passed: ['good', 'agrees'], failed: ['bad', 'does not agree'], no_evidence: ['', 'not confirmed'] },
    held = x.checks.filter((k) => k.outcome === 'passed').length,
    proofBox = h('div.list.proof-of');
  const proofOf = {
    held: () =>
      x.checks.map((k) =>
        h(
          'details.ck',
          { name: 'ck', open: k.outcome === 'failed' && k === x.checks.find((y) => y.outcome === 'failed') },
          h(
            'summary',
            null,
            h(`i.dot${OUT[k.outcome][0] ? `.${OUT[k.outcome][0]}` : ''}`),
            h('b', null, NAMES[k.name]),
            h('span', null, OUT[k.outcome][1]),
          ),
          h('p', null, k.says),
        ),
      ),
    limits: () => x.statement.map((p) => h('p.lim', null, p)),
    notes: () => x.notes.map((p) => h('p.lim', null, p)),
  };
  const proof = Pane(
    '.proof',
    'What it rests on',
    Lens(
      [
        ['held', `${held} of ${x.checks.length} agree`],
        ['limits', 'Its limits'],
        ['notes', 'Notes'],
      ],
      'held',
      (v) => {
        put(proofBox, proofOf[v]());
        proofBox.scrollTop = 0;
      },
      'What it rests on',
    ),
    proofBox,
  );
  put(proofBox, proofOf.held());

  const figures = Figures(x, stamp, book),
    list = List({ rows, shade, stamp, signed, pin: (d) => curve.pin(d), light: (d) => curve.light(d) });
  const el = h(
    `main.record-room.is-ready${signed ? '' : '.unsigned'}`,
    null,
    hero,
    h('div.aside', null, file, whom, proof),
    list.el,
    figures,
  );
  show(el);
}

/** The tables of the file, as they are: the same lines and the same cents. A line that adds something is drawn as the step it is. */
function Figures(x, stamp, book) {
  const SHORT = [
      [/^Result of perps/, 'Result'],
      [/^Dollar account/, 'Dollars'],
      [/^All fees/, 'Fees'],
      [/, in coins$/, (t) => t.split(',')[0]],
      [/^An estimate/, 'Estimate'],
      [/^Trades$/, 'Traded'],
      [/^Perps open/, 'Open'],
      [/^Perps paid/, 'Others'],
    ],
    name = (t) => {
      const [, w] = SHORT.find(([re]) => re.test(t.title)) ?? [null, t.title];
      return typeof w === 'function' ? w(t.title) : w;
    };
  const box = h('div.list.steps-of'),
    pane = Pane('.figures', null, null),
    total = /^(The result after everything|All fees together|With the dollars)/,
    edge = /^At the (start|end)/;
  // The file has whole cents, cut off, and what the cutting makes in a line of its own. Under a sum stand all its digits, so that everybody sees it is the figure from above.
  const all = { 'The result after everything': book.together, 'All fees together': -book.fees },
    end = D.of(x.totals.accounts[0].end),
    exactly = (t, r) => {
      const v = all[r.says] ?? (t.title.startsWith('Dollar account') && r.says.startsWith('At the end') ? end : null);
      return v === null || r.amount === null || D.of(r.amount) === v ? null : `exactly ${minus(many(D.say(v)))}`;
    };
  const parts = x.tables.map((t, i) => {
    const sums = t.rows.map((r) => (r.amount === null ? null : D.of(r.amount))),
      isStep = t.rows.some((r) => total.test(r.says) || edge.test(r.says));
    // What it all comes to stands last, as on every bill, and the rounding right above it.
    const rank = (r) => (total.test(r.says) ? 2 : t.rows.some((q) => total.test(q.says)) && r.says.startsWith('Rounding') ? 1 : 0),
      list = t.rows.map((r, k) => k).sort((a, b) => rank(t.rows[a]) - rank(t.rows[b]) || a - b);
    let run = 0n;
    const spans = [];
    for (const k of list)
      spans[k] = ((r) => {
        const v = sums[k];
        if (v === null) return null;
        if (total.test(r.says)) return [0n, v];
        if (edge.test(r.says)) {
          run = v;
          return [0n, v];
        }
        const was = run;
        run += v;
        return [was, run];
      })(t.rows[k]);
    const lo = spans.reduce((m, s) => (s ? [m, s[0], s[1]].reduce((a, b) => (b < a ? b : a)) : m), 0n),
      hi = spans.reduce((m, s) => (s ? [m, s[0], s[1]].reduce((a, b) => (b > a ? b : a)) : m), 0n),
      all = hi - lo || 1n,
      at = (v) => Number(((v - lo) * 10_000n) / all) / 100;
    return h(
      'section.t',
      { 'data-t': String(i) },
      h('h3', null, t.title),
      list.map((k) => {
        const r = t.rows[k],
          s = spans[k],
          big = total.test(r.says) || edge.test(r.says);
        return h(
          `div.item${big ? '.whole' : ''}`,
          null,
          h(
            'span.name',
            null,
            r.says,
            r.more || exactly(t, r)
              ? h('small', null, [exactly(t, r), r.more.replace(/^\((.*)\)$/, '$1')].filter(Boolean).join(', '))
              : null,
          ),
          isStep
            ? h(
                'i.fall',
                null,
                s
                  ? h(`i${big ? '.whole' : sums[k] < 0n ? '.minus' : '.plus'}`, {
                      style: `left:${Math.min(at(s[0]), at(s[1]))}%;width:${Math.abs(at(s[1]) - at(s[0]))}%`,
                    })
                  : null,
              )
            : null,
          h('span.n', null, r.amount === null ? '–' : minus(many(r.amount))),
        );
      }),
      t.note ? h('p.small.t-note', null, t.note) : null,
    );
  });
  const to = (v) => {
    for (const p of parts) p.classList.toggle('on', p.dataset.t === String(v));
    box.scrollTo({ top: v === 0 ? 0 : parts[v].offsetTop - box.offsetTop, behavior: 'smooth' });
  };
  put(box, parts);
  parts[0]?.classList.add('on');
  pane.append(
    h('div.title', null, h('h2', null, 'How it adds up'), stamp() ?? h('span.dim', null, 'as in the file')),
    h(
      'div.t-lens',
      null,
      Lens(
        x.tables.map((t, i) => [i, name(t)]),
        0,
        (v) => to(Number(v)),
        'The tables of the file',
      ),
    ),
    box,
  );
  return pane;
}

/** Every row of the file, the newest first. */
function List({ rows, shade, stamp, signed, pin, light }) {
  const groups = {
    trades: rows.filter((r) => r.type === 'trade'),
    funding: rows.filter((r) => r.type === 'funding'),
    moves: rows.filter((r) => !['trade', 'funding'].includes(r.type)),
    all: rows,
  };
  let kind = groups.trades.length ? 'trades' : 'all',
    only = null,
    shown = 0,
    set = [];
  const box = h('div.list'),
    chip = h('span.only');
  const money = (v, sign) => {
    if (v === null) return '';
    const n = D.of(v);
    return n === 0n ? '–' : [sign && n > 0n ? '+' : '', exact(v)];
  };
  const row = (r) => {
    const base = r.market?.split('/')[0],
      [, does, side] = /^(Open|Close) (Long|Short)/.exec(r.note ?? '') ?? [],
      isMove = !['trade', 'funding'].includes(r.type),
      app = r.app && D.of(r.appFee ?? '0') !== 0n;
    const what =
      r.type === 'trade' && r.side
        ? [
            side ? h(`span.${side.toLowerCase()}`, null, side) : r.side === 'buy' ? 'Bought' : 'Sold',
            ` ${many(r.size)} ${base}`,
            h(
              'small',
              null,
              does ? (does === 'Open' ? 'opened' : 'closed') : side ? '' : /^(Buy|Sell)$/.test(r.note ?? '') ? 'coins' : r.note,
            ),
          ]
        : r.type === 'funding'
          ? [`Funding, ${base}`, h('small', null, r.note?.replace('whole day in one sum, ', 'a day in one, ') ?? '')]
          : [
              r.type === 'trade' ? `The same trade, in ${base}` : (KIND[r.type] ?? r.type),
              h('small', null, r.type !== 'trade' && r.note && !['deposit', 'withdrawal', 'into staking'].includes(r.note) ? r.note : ''),
            ];
    const n = r.result ?? r.funding ?? (isMove || (r.type === 'trade' && !r.side) ? r.change : null),
      inCoin = r.token && r.token !== 'USDC';
    return h(
      'div.item',
      { 'data-day': r.time.slice(0, 10), title: `Row ${r.seq} of the file${r.hash ? `, ${r.hash}` : ''}` },
      h('span.r-at', null, day(r.time), h('small', null, r.time.slice(11, 16))),
      base ? Coin(base, 15) : Mark(isMove && D.of(r.change ?? '0') < 0n ? 'out' : 'wallet'),
      h('span.name', null, what, h('small.when.phone-only', null, `${day(r.time)}, ${r.time.slice(11, 16)}`)),
      h('span.n.r-price', null, r.price ? many(r.price) : ''),
      h(
        `span.n.r-made${n && D.of(n) < 0n && !isMove ? '.down' : ''}`,
        null,
        inCoin && n ? [minus(many(n)), h('small', null, ` ${r.token}`)] : money(n, !isMove),
      ),
      h('span.n.r-venue', null, money(r.venueFee)),
      h('span.n.r-app', null, app ? money(r.appFee) : r.type === 'trade' && r.side ? '–' : ''),
      h('span.r-who', null, app ? [h('i.sw', { style: `background:${shade(r.app)}` }), r.app.startsWith('0x') ? short(r.app) : r.app] : ''),
      signed
        ? h(
            'span.n.r-after',
            null,
            r.balanceAfter === null ? '' : inCoin ? [many(r.balanceAfter), h('small', null, ` ${r.token}`)] : exact(r.balanceAfter),
          )
        : null,
    );
  };
  const more = () => {
    box.append(...set.slice(shown, shown + 80).map(row));
    shown = Math.min(set.length, shown + 80);
  };
  const lay = () => {
    set = groups[kind]
      .filter((r) => !only || r.time.startsWith(only))
      .slice()
      .reverse();
    shown = 0;
    box.replaceChildren();
    more();
    box.scrollTop = 0;
    if (!set.length) put(box, h('div.empty', null, h('b', null, only ? `Nothing of this kind on ${day(only)}` : 'Nothing of this kind')));
    put(
      chip,
      only
        ? h(
            'button.press.quiet',
            {
              type: 'button',
              onclick: () => {
                pin(null);
                el.day(null);
              },
            },
            day(only),
            Mark('shut'),
          )
        : null,
    );
  };
  box.addEventListener(
    'scroll',
    () => {
      if (shown < set.length && box.scrollTop + box.clientHeight > box.scrollHeight - 400) more();
    },
    { passive: true },
  );
  box.addEventListener('pointerover', (e) => light(e.target.closest('.item')?.dataset.day ?? null));
  box.addEventListener('pointerleave', () => light(null));
  const counts = [
      ['trades', `Trades ${groups.trades.filter((r) => r.side).length}`],
      ['funding', `Funding ${groups.funding.length}`],
      ['moves', `In and out ${groups.moves.length}`],
      ['all', `All ${rows.length}`],
    ].filter(([k]) => groups[k].length),
    lens = Lens(
      counts,
      kind,
      (v) => {
        kind = v;
        lay();
      },
      'Which rows',
    );
  const pane = Pane(
    '.rows',
    'Every trade, every fee',
    h('span.r-do', null, stamp(), chip, lens),
    h(
      'div.head-row',
      null,
      h('span.r-at', null, 'UTC'),
      h('span.name', { style: 'padding-left:26px;color:inherit' }, 'what'),
      h('span.n.r-price', null, 'price'),
      h('span.n.r-made', null, 'result'),
      h('span.n.r-venue', null, 'Hyperliquid'),
      h('span.n.r-app', null, 'app fee'),
      h('span.r-who', null, 'to'),
      signed ? h('span.n.r-after', null, 'dollars after') : null,
    ),
    box,
    h(
      'button.press.quiet.phone-only.all-of',
      {
        type: 'button',
        onclick: (e) => {
          box.classList.add('all');
          more();
          e.currentTarget.remove();
        },
      },
      'Show more of them',
    ),
  );
  lay();
  const el = {
    el: pane,
    day: (d) => {
      only = d;
      if (d && !groups[kind].some((r) => r.time.startsWith(d))) {
        kind = 'all';
        lens.choose('all');
      }
      lay();
    },
  };
  return el;
}
