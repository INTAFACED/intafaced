import { readAs } from './amounts.js';
import { readable } from './arrived.js';
import { h, Lens, Mark, put, short } from './kit.js';
import { csvOf } from './csv.js';
import { D } from './money.js';
import { go, load } from './page.js';
import { isBack, light } from './picture.js';
import { Act, Address, call, codeOf, coins, dayWord, FREE, LINES, Pane, plain, read_, S, some } from './shared.js';

// ---------- the list
const FIELD = (code) =>
  code.startsWith('amount') || code === 'over_limit_per_person'
    ? 'amount'
    : code.startsWith('address')
      ? 'address'
      : code.startsWith('reference')
        ? 'reference'
        : null;
/** The two ways that a doubtful amount can be meant, and an amount without its currency, are one press away. So is one like 1.234,56, which has one meaning. */
const offers = (x, l) => {
  if (x.code === 'amount_has_comma') return [...new Set(['point', 'comma'].map((way) => readAs(way, l.amount)).filter((v) => v !== null))];
  const m =
    x.code === 'amount_two_ways'
      ? /Write (\d+), or (\d+(?:\.\d+)?)\.$/.exec(x.message)
      : /^Take the currency out: (\d+(?:\.\d+)?)$/.exec(x.message);
  return m ? m.slice(1) : [];
};
const editOf = (p) => {
    if (S.edit?.of !== `${p.id} ${p.version}`) S.edit = { of: `${p.id} ${p.version}`, cells: new Map(), out: new Set() };
    return S.edit;
  },
  edited = (p) => {
    const e = editOf(p);
    return new Set([...e.cells.keys(), ...e.out]).size;
  };
/** Shows every line of the list that is open. */
export let refill = null;
export function List(p, { mine = false, before = null, marks = new Map(), sort = null } = {}) {
  const problems = new Map(),
    total = p.people > 1 && p.total !== null ? Number(p.total) : 0;
  if (p.state !== 'paid') for (const x of p.problems) if (x.line !== null) problems.set(x.line, [...(problems.get(x.line) ?? []), x]);
  const edit = mine && p.state === 'draft' ? editOf(p) : null,
    more = edit
      ? () => {
          again.hidden = !edited(p);
          const n = edited(p);
          again.firstChild.textContent = `${some(n, 'line')} changed, not checked yet`;
          const { sum, missing } = readable({ lines: p.lines.filter((l) => !edit.out.has(l.line)) }, amountNow);
          put(again.children[1], `${plain(sum)} USDC${missing ? ` without ${some(missing, 'amount')}` : ''}`);
        }
      : null;
  /** What a line pays as it stands here now. One that is written in a way with two meanings is none yet. */
  const amountNow = (l) => {
    const own = edit.cells.get(l.line)?.amount;
    if (own === undefined) return read_(l, p);
    return /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/.test(own) && !/^[1-9]\d{0,2}\.\d{3}$/.test(own) ? own : null;
  };
  const Cell = (l, f, bad) => {
    const own = edit.cells.get(l.line)?.[f] ?? l[f] ?? '',
      box = h(
        `span.field${bad ? '.wrong' : ''}`,
        null,
        h('input', {
          value: own,
          spellcheck: 'false',
          autocomplete: 'off',
          'aria-label': `${f}, line ${l.line}`,
          oninput: (e) => {
            const v = e.target.value.trim();
            edit.cells.set(l.line, { ...edit.cells.get(l.line), [f]: v });
            if (v === (l[f] ?? '')) {
              const c = edit.cells.get(l.line);
              delete c[f];
              if (!Object.keys(c).length) edit.cells.delete(l.line);
            }
            more();
          },
          onkeydown: (e) => e.key === 'Enter' && again.querySelector('button').click(),
        }),
      );
    return box;
  };
  /** The first line of each person: with two lines somebody reads their last payment once. */
  const firstOf = new Map([...p.lines].reverse().map((l) => [l.address.toLowerCase(), l.line]));
  /** The warning below it names the same payment already. */
  const saysSo = (l, has) =>
    has.some(
      (x) =>
        x.code === 'paid_before' &&
        x.earlier?.title === l.lately.title &&
        (l.lately.payouts === 1 || (x.earlier.amount !== undefined && D.of(x.earlier.amount) === D.of(l.lately.amount))),
    );
  const rowOf = (l) => {
    const has = problems.get(l.line) ?? [],
      wrong = new Set(has.filter((x) => x.level === 'error').map((x) => FIELD(x.code))),
      mark = marks.get(l),
      was = before?.get(l.address.toLowerCase()),
      out = edit?.out.has(l.line),
      cell = (f, stands) => (edit && wrong.has(f) ? Cell(l, f, true) : stands);
    const row = h(
      `div.row${out ? '.out' : ''}`,
      {
        'data-line': String(l.line),
        'data-find': `${l.name ?? ''} ${l.address} ${l.reference ?? ''}`.toLowerCase(),
        onpointerenter: () => light(l.line, true),
        onpointerleave: () => light(null, true),
      },
      h(
        'div.item',
        null,
        h('span.l-n', null, String(l.line)),
        h('span.name', null, l.name ?? h('span.dim', null, 'no name')),
        h('span.l-ref', null, cell('reference', l.reference ?? '')),
        h('span.l-addr', null, cell('address', Address(l.address))),
        h(
          'span.n.l-amt',
          null,
          cell(
            'amount',
            read_(l, p)
              ? isBack(l)
                ? h('s', { title: 'It came back, so it is not in what was paid' }, coins(l.amount))
                : coins(l.amount)
              : l.amount || '?',
          ),
        ),
        before ? h('span.n.l-was', null, was ? coins(was.amount) : l.newAddress ? 'never' : '') : null,
        !mine && total
          ? h(
              'span.l-share',
              null,
              h('i.share', null, h('i', { style: `width:${Math.max(0.6, (100 * Number(l.amount)) / total)}%` })),
              h('small', null, `${((100 * Number(l.amount)) / total).toFixed(1)}%`),
            )
          : null,
        h(
          'span.l-state',
          null,
          mine
            ? p.state === 'draft'
              ? has.some((x) => x.level === 'error')
                ? h('b.down', null, 'to fix')
                : has.length
                  ? 'to read'
                  : 'right'
              : [h(`i.dot${l.state === 'paid' ? '.good' : ['refused', 'returned'].includes(l.state) ? '.bad' : ''}`), LINES[l.state]]
            : [
                l.newAddress && !['seen', 'paid'].includes(l.state) ? h('b.tag', null, 'never paid before') : null,
                mark ? h('b.tag.changed', null, mark === 'new' ? 'new in this list' : 'changed') : null,
              ],
        ),
        mine
          ? h(
              'span.l-link',
              null,
              l.receiptUrl
                ? h(
                    'button.press.quiet.x',
                    {
                      type: 'button',
                      title: 'Their own page',
                      'aria-label': `The page of ${l.name ?? short(l.address)}`,
                      onclick: () => go(`/r/${codeOf(l.receiptUrl)}`),
                    },
                    Mark('out'),
                  )
                : edit
                  ? h(
                      'button.press.quiet.x',
                      {
                        type: 'button',
                        title: out ? 'Put this line back' : 'Take this line out',
                        'aria-label': out ? `Put line ${l.line} back` : `Take line ${l.line} out`,
                        onclick: () => {
                          if (out) edit.out.delete(l.line);
                          else edit.out.add(l.line);
                          row.replaceWith(rowOf(l));
                          more();
                        },
                      },
                      Mark(out ? 'back' : 'shut'),
                    )
                  : null,
            )
          : null,
      ),
      mark && mark !== 'new'
        ? h(
            'p.why',
            null,
            `before: ${['name', 'reference', 'address', 'amount']
              .filter((f) => l[f] !== mark[f])
              .map((f) => (f === 'amount' ? `${plain(mark[f])} USDC` : (mark[f] ?? `no ${f}`)))
              .join(', ')}`,
          )
        : null,
      // No warning and nothing to tick: whoever looks at the line sees it, and decides.
      l.lately && FREE.includes(p.state) && !out && firstOf.get(l.address.toLowerCase()) === l.line && !saysSo(l, has)
        ? h(
            'p.why.lately',
            null,
            `got ${plain(l.lately.amount)} ${l.lately.payouts > 1 ? `in ${l.lately.payouts} payouts, the last ` : ''}${dayWord(l.lately.paidAt)}, ${l.lately.title}`,
          )
        : null,
      out
        ? null
        : (has.some((x) => x.level === 'error') && mine ? has.filter((x) => x.level === 'error') : has).slice(0, 4).map((x) =>
            h(
              `p.why.${x.level}`,
              null,
              h('span', null, x.message),
              mine && edit
                ? offers(x, l).map((v) =>
                    h(
                      'button.press.quiet',
                      {
                        type: 'button',
                        onclick: () => {
                          edit.cells.set(l.line, { ...edit.cells.get(l.line), amount: v });
                          row.replaceWith(rowOf(l));
                          more();
                        },
                      },
                      v,
                    ),
                  )
                : null,
            ),
          ),
    );
    return row;
  };
  const err = h('div.err'),
    again = h(
      'div.recheck',
      { hidden: true },
      h('b', null, ''),
      h('span.then'),
      err,
      edit
        ? Act(
            'Check again',
            async () => {
              await call('POST', `/v1/payouts/${p.id}/list`, { version: p.version, list: { csv: csvOf(p, edit) } });
              S.edit = null;
              await load();
            },
            err,
            '.main-do.slim',
          )
        : null,
    );
  const count = (level) => p.lines.filter((l) => problems.get(l.line)?.some((x) => x.level === level)).length,
    back = p.lines.filter((l) => ['refused', 'returned'].includes(l.state)).length,
    fits = (l) =>
      S.filter === 'fix'
        ? problems.get(l.line)?.some((x) => x.level === 'error')
        : S.filter === 'read'
          ? problems.get(l.line)?.some((x) => x.level === 'warning')
          : S.filter === 'back'
            ? ['refused', 'returned'].includes(l.state)
            : true;
  const of_ = [
    ['all', 'All'],
    count('error') && mine ? ['fix', `To fix ${count('error')}`] : null,
    count('warning') ? ['read', `To read ${count('warning')}`] : null,
    back && p.people > 1 ? ['back', `Came back ${back}`] : null,
  ].filter(Boolean);
  if (!of_.some(([k]) => k === S.filter)) S.filter = 'all';
  const list = h('div.list', { 'data-keep': 'list' }),
    /** What needs somebody stands first, each part in the order of the file: to fix, came back, changed since it was read, to read. */
    rank = (l) => {
      const has = problems.get(l.line) ?? [];
      return (mine && has.some((x) => x.level === 'error')) || isBack(l) || marks.has(l) ? 0 : has.length ? 1 : 2;
    },
    lines = (sort ? [...p.lines].sort(sort) : [...p.lines]).sort((a, b) => rank(a) - rank(b)),
    fill = () => {
      const f = S.find.trim().toLowerCase(),
        some_ = lines
          .filter(fits)
          .map(rowOf)
          .filter((r) => !f || r.dataset.find.includes(f));
      put(list, some_.length ? some_ : h('p.words', null, 'Nobody in this list fits that.'));
      if (more) more();
    };
  const find = h(
    'label.field.find',
    null,
    Mark('find'),
    h('input', {
      value: S.find,
      placeholder: 'A name, an address',
      'aria-label': 'Find somebody in the list',
      oninput: (e) => {
        S.find = e.target.value;
        fill();
      },
    }),
  );
  const pane = Pane(
    '.the-list',
    p.people === 1 ? 'One person' : 'Everybody',
    h(
      'div.r-do',
      null,
      of_.length > 1
        ? Lens(
            of_,
            S.filter,
            (v) => {
              S.filter = v;
              fill();
            },
            'Which lines',
          )
        : null,
      p.people > 6 ? find : null,
    ),
    h(
      'div.head-row',
      null,
      h('span.l-n', null, 'Line'),
      h('span.name', null, 'Name'),
      h('span.l-ref', null, 'Reference'),
      h('span.l-addr', null, 'Address'),
      h('span.n.l-amt', null, 'USDC'),
      before ? h('span.n.l-was', null, 'Last time') : null,
      !mine && total ? h('span.l-share', null, 'Of the whole') : null,
      h('span.l-state', null, mine ? 'State' : ''),
      mine ? h('span.l-link') : null,
    ),
    list,
    again,
  );
  pane.classList.toggle('has-was', !!before);
  pane.classList.toggle('mine', mine);
  fill();
  refill = () => {
    pane.querySelector('.lens')?.choose('all');
    const field = find.querySelector('input');
    field.value = '';
    fill();
  };
  return pane;
}
