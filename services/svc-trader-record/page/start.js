import { notAnAddress } from '@intafaced/trader-record-contract/address';
import { bookOf } from './book.js';
import { dropsOn } from './check.js';
import { Curve } from './curve.js';
import { h, put, cash, short, day, Mark } from './kit.js';
import { go as goTo, lines, open, show, title } from './page.js';
import { forget } from './remove.js';
import { api, now } from './service.js';
import { Act, AGAINST, became, DAY, EXAMPLE, example, here, keyFor, kept, long, mine, pace, Pane, Press, Sheet } from './shared.js';

/** The way in. */
function Ask({ value = '', words = '' } = {}) {
  let from = 'first',
    date = '';
  const err = h('div.under', null, words ? h('p.no', null, words) : null),
    year = new Date(now()).getUTCFullYear();
  /** What is wrong with it, or null. */
  const wrong = () => {
    const t = input.value.trim();
    return /^0x[0-9a-fA-F]{40}$/.test(t) ? null : notAnAddress(t);
  };
  const say = (what) => {
    field.classList.add('wrong');
    put(err, h('p.no', null, what));
  };
  /** Whoever is still typing hears nothing before it is too long. */
  const typing = () => {
    field.classList.remove('wrong');
    put(err);
    if (input.value.trim().length > 41 && wrong() !== null) say(wrong());
  };
  /** Runs after the press that took the cursor away: what that one says stays. */
  const left = () => {
    if (document.activeElement !== input && input.value.trim() !== '' && wrong() !== null) say(wrong());
  };
  const input = h('input', {
    value,
    placeholder: '0x…',
    autocomplete: 'off',
    autocapitalize: 'off',
    spellcheck: 'false',
    'aria-label': 'A Hyperliquid address',
    oninput: typing,
    onblur: () => setTimeout(left, 120),
    onkeydown: (e) => e.key === 'Enter' && go.click(),
  });
  const go = Act(
    'Make the record',
    async () => {
      try {
        if (wrong() !== null) throw new Error(wrong());
        const body = { address: input.value.trim() };
        if (from === 'day' && !/^20\d\d-\d\d-\d\d$/.test(date))
          throw new Error('This is not a date we can use. Choose it from the calendar.');
        if (from !== 'first') body.from = `${from === 'year' ? `${year}-01-01` : date}T00:00:00Z`;
        if (follow.checked) body.follow = true;
        const record = await api('POST', '/v1/records', body, keyFor(body));
        mine.note(record);
        became(record.id);
        open(record.id, record);
      } catch (e) {
        field.classList.add('wrong');
        input.focus();
        throw e;
      }
    },
    err,
    '.main-do.slim',
  );
  const field = h('div.field.line', null, Mark('find'), input, go),
    follow = h('input', { type: 'checkbox' });
  const pickDay = h('input', {
      type: 'date',
      max: new Date(now() - DAY).toISOString().slice(0, 10),
      'aria-label': 'Start on (UTC)',
      onchange: () => (date = pickDay.value),
    }),
    dayBox = h('span.field.date', { hidden: true }, pickDay);
  const starts = h(
    'div.f-chips',
    { role: 'group', 'aria-label': 'Where it starts' },
    [
      ['first', 'From the first trade'],
      ['year', `From 1 January ${year}`],
      ['day', 'From another day'],
    ].map(([k, w]) =>
      h(
        'button',
        {
          type: 'button',
          'aria-pressed': String(k === from),
          onclick: (e) => {
            from = k;
            for (const b of starts.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
            dayBox.hidden = k !== 'day';
          },
        },
        w,
      ),
    ),
  );
  const box = h(
    'div.ask-in',
    null,
    field,
    err,
    h(
      'div.ask-more',
      null,
      starts,
      dayBox,
      h('label.tick', null, follow, h('i'), h('span', null, 'Keep following this address, so its record stays complete')),
    ),
  );
  box.input = input;
  return box;
}
/** What a record takes, before anybody asks. */
const takes = () =>
  pace.pointsPerMinute === null
    ? 'This service may not ask Hyperliquid anything yet, so it makes no new records.'
    : pace.small
      ? `A record takes about ${long(pace.small)} now for an address with a few trades, about ${long(pace.middle)} for one with some hundred, and longer for a busy one. You can close the page meanwhile.`
      : '';

export const Gets = () =>
  Pane(
    '.gets',
    'What you get',
    null,
    h(
      'div.body',
      null,
      h(
        'p.said',
        null,
        h('b', null, 'A signed file to attach for a bank or a tax office,'),
        ' when we find no gap and no contradiction in Hyperliquid’s records of this address. It is not a tax return and not tax advice.',
      ),
      h(
        'p.said',
        null,
        h('b', null, 'Many addresses get none:'),
        ' very busy ones, those that used lending, and those whose oldest trades Hyperliquid no longer has. You then see the figures without a signature, and what is missing.',
      ),
      h('p.said', null, 'Read-only: no wallet, no keys, no orders.'),
    ),
  );
export const Happens = () =>
  Pane(
    '.happens',
    'What happens with the address',
    null,
    h(
      'div.body',
      null,
      h(
        'ul',
        null,
        [
          [
            'Our server sees it and keeps it,',
            ` with all it has read about it and the finished record. ${kept()} If you let it follow the address, it goes on reading.`,
          ],
          [
            'You can delete it.',
            ' The button is on the page of your record, in the browser you made it with: only that one gets the key to it. Whoever has the link can read the record, but not delete it. With the last record of an address goes all we have read about it, and following it ends.',
          ],
          [
            'It asks four places:',
            ' Hyperliquid, its explorer and its daily files of apps, and Arbitrum’s public node. Hyperliquid and its explorer see the address. The files are asked for by app and day, Arbitrum by transaction.',
          ],
          [
            'It also looks up the other side of a transfer.',
            ' When you sent something to another address or got something from one, it asks Hyperliquid for the entry that address has of it, and keeps the answer.',
          ],
          [
            'It gives the address to no trading bot of ours.',
            ' This service talks to nobody but those four places, and it places no orders.',
          ],
        ].map(([b, t]) => h('li', null, h('b', null, b), t)),
      ),
    ),
  );
/** The bank's way in, on every page that has room for it. A file can be dropped right here. */
const Door = () =>
  dropsOn(
    Pane(
      '.door',
      'Is a file genuine?',
      null,
      h(
        'div.body',
        null,
        h(
          'button.drop-small',
          { type: 'button', onclick: () => goTo('check') },
          Sheet('asks'),
          h('span', null, h('b', null, 'For a bank or a tax office'), h('small', null, 'Drop the CSV or PDF here, or choose it')),
        ),
      ),
    ),
  );
function Mine() {
  const list = mine.read(),
    WORDS = { ready: 'ready', reading: 'was being read', failed: 'came to nothing' };
  return Pane(
    '.mine',
    'On this device',
    list.length ? String(list.length) : null,
    h(
      'div.list',
      null,
      list.length
        ? list.map((r) =>
            h(
              'div.item',
              null,
              h(
                'button.go-to',
                { type: 'button', onclick: () => open(r.id) },
                h(`i.dot${r.state === 'signed' ? '.good' : r.state === 'reading' ? '' : '.bad'}`),
                h('span.name', null, short(r.address)),
                h('span.dim', null, WORDS[r.state] ?? r.state, r.key || r.link ? null : ', only to read'),
                h('span.n', null, day(r.at)),
              ),
              h(
                'button.x',
                {
                  type: 'button',
                  title: r.key ? 'Forget it here, or delete it' : 'Forget it here. The record itself stays.',
                  'aria-label': `Forget ${short(r.address)} on this device`,
                  onclick: (e) => {
                    const item = e.currentTarget.closest('.item'),
                      away = () => {
                        mine.drop(r.id);
                        item.remove();
                      };
                    if (r.key) forget(r, away);
                    else away();
                  },
                },
                Mark('shut'),
              ),
            ),
          )
        : h('div.empty', null, h('b', null, 'Nothing yet'), h('span', null, 'A record you make is listed here, so you find it again.')),
    ),
  );
}

export async function start({ value, words } = {}) {
  title('Trader’s record');
  lines(null);
  const ask = Ask({ value, words }),
    hero = Pane(
      '.hero.ask',
      null,
      null,
      h(
        'div.ask-head',
        null,
        h('h1', null, 'What did you make, what did you pay, and to whom?'),
        h('p', null, 'Paste a Hyperliquid address. You get every trade and every fee in one file.'),
      ),
      ask,
      h('p.small.pace', null, takes()),
      h('div.example'),
    ),
    el = h(
      'main.record-room.is-start',
      null,
      hero,
      Gets(),
      Happens(),
      h('div.aside', null, Door(), Mine(), Pane('.how-long', 'What is held against what', null, h('div.body', null, AGAINST()))),
    );
  show(el);
  const opened = here.turn;
  let r, rows;
  try {
    ({ record: r, events: rows } = await example());
  } catch {
    return;
  }
  if (opened !== here.turn) return;
  const book = bookOf(r.result, rows),
    curve = Curve({ book, still: true });
  put(
    hero.querySelector('.example'),
    h(
      'div.ex-head',
      null,
      h('span', null, 'An example, with made-up figures'),
      h(
        'span.ex-figs',
        null,
        h('span', null, 'made ', h('b', null, cash(book.together))),
        h('span', null, 'paid ', h('b', null, cash(book.fees))),
        book.paid
          .filter((p) => p.app)
          .slice(0, 2)
          .map((p) => h('span', null, `to ${p.name} `, h('b', null, cash(p.amount)))),
      ),
      Press('Look at it', () => open(EXAMPLE)),
    ),
    curve.el,
  );
}
