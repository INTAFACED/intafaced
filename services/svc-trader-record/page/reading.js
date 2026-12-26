import { h, put, many, Mark } from './kit.js';
import { lines, reached, show, title } from './page.js';
import { remove } from './remove.js';
import { api } from './service.js';
import { AGAINST, answered, atTime, copy, followed, here, long, mayDelete, mine, Pane, Press, say, some } from './shared.js';
import { Gets, Happens, start } from './start.js';
import { render } from './record.js';

/** While a record is being read. */
/** The service's own steps, in five that somebody can follow. A step it has never named stands there in its own words. */
const STAGES = [
  ['Reading what is listed', /^(waiting$|reading )/],
  ['Which app it was', /^looking up apps/],
  ['Hyperliquid’s own figures', /^(taking the figures|looking up)/],
  ['Holding every figure against another', /^(holding|the answers|it all fits)/],
  ['Writing the file', /^writing/],
];
export async function reading(record) {
  const id = record.id,
    opened = here.turn,
    r = { head: h('h1'), left: h('strong.fig'), under: h('p'), step: h('span.now-is'), stages: h('div.stages'), field: h('div.field-of') },
    seen = { transfers: 0, funding: 0, trades: 0 };
  const lanes = Object.fromEntries(
    [
      ['transfers', 'paid in and out'],
      ['funding', 'funding payments'],
      ['trades', 'trades'],
    ].map(([k, w]) => {
      const n = h('b', null, '0'),
        bed = h('div.bed');
      r.field.append(h('div.lane', null, h('div.l-name', null, n, h('span', null, w)), bed));
      return [k, { n, bed }];
    }),
  );
  const link = () => copy(`${location.origin}/#${id}`, 'The link is copied. It leads back to this record.');
  const el = h(
    'main.record-room.is-reading',
    null,
    Pane(
      '.hero.waits',
      null,
      null,
      h(
        'div.h-head',
        null,
        h('div', null, r.head, r.left, r.under),
        h(
          'div.leave',
          null,
          h('b', null, 'You can close this page.'),
          h('span', null, 'Save its link first: it leads back to your record.'),
          Press([Mark('link'), 'Copy the link'], link),
        ),
      ),
      r.stages,
      h('div.f-head', null, h('span', null, 'Read so far, one mark for each'), r.step),
      r.field,
    ),
    Gets(),
    Happens(),
    h(
      'div.aside',
      null,
      Pane(
        '.how-long.nine',
        'What comes after that',
        null,
        h('div.body', null, AGAINST(), h('p.small', null, 'Only when all nine agree is the file signed.')),
      ),
      record.followedSince || mayDelete(record)
        ? Pane(
            '.stop',
            null,
            null,
            h(
              'div.body',
              null,
              record.followedSince ? h('p.small', null, followed(record)) : null,
              mayDelete(record)
                ? h(
                    'div.acts',
                    null,
                    Press('Stop, and delete this', () => remove(record), '.press.quiet.down'),
                  )
                : null,
            ),
          )
        : null,
    ),
  );
  lines(record);
  show(el);
  let at = 0;
  const draw = (rec) => {
    const p = rec.progress,
      known = STAGES.findIndex(([, is]) => is.test(p.step));
    // While it waits for an answer it stays where it was.
    if (known >= 0) at = known;
    // Nobody knows how long it takes before every list is read. Until then it says how far it has come.
    const upTo = p.readTo && atTime(`${p.readTo}T00:00:00Z`).split(',')[0];
    put(r.head, p.minutesLeft !== null ? 'About so long to go' : upTo ? 'Read up to' : 'Read so far');
    put(
      r.left,
      p.minutesLeft !== null
        ? long(p.minutesLeft)
        : upTo ||
            (p.trades + p.funding + p.transfers
              ? some(p.trades + p.funding + p.transfers, 'entry').replace(/entrys$/, 'entries')
              : 'Nothing yet'),
    );
    put(
      r.under,
      `${p.minutesLeft !== null ? 'Longer if the answers don’t fit together.' : 'How long it still takes is known once every list is read.'}${p.isBesideOthers ? ' Another record is being made as well, so this takes longer.' : ''}`,
    );
    title(p.minutesLeft === null ? (upTo ? `Read up to ${upTo}` : 'Reading') : `${p.minutesLeft} min to go`);
    put(
      r.stages,
      STAGES.map(([w], i) => h(`span${i < at ? '.done' : i === at ? '.on' : ''}`, null, w)),
    );
    put(r.step, h('i.dot'), p.step[0].toUpperCase() + p.step.slice(1));
    for (const [k, { n, bed }] of Object.entries(lanes)) {
      if (n.textContent !== many(p[k])) put(n, many(p[k]));
      // One mark for one entry, as long as that can be drawn. After that a mark stands for more, and says so.
      const each = p[k] > 1500 ? 10 ** Math.ceil(Math.log10(p[k] / 1500)) : 1,
        marks = Math.ceil(p[k] / each);
      if (bed.dataset.each !== String(each)) {
        bed.replaceChildren();
        seen[k] = 0;
        bed.dataset.each = String(each);
        bed.title = each > 1 ? `One mark is ${each}` : '';
      }
      const most = Math.max(p.trades, p.funding, p.transfers);
      r.field.dataset.size = most <= 180 ? 'big' : most <= 520 ? 'mid' : 'fine';
      for (; seen[k] < marks; seen[k]++) bed.append(h('i'));
    }
  };
  draw(record);
  reached(true);
  for (;;) {
    await new Promise((ok) => setTimeout(ok, 2000));
    if (opened !== here.turn) return;
    try {
      record = await api('GET', `/v1/records/${id}`);
      reached(true);
    } catch (e) {
      if (opened !== here.turn) return;
      if (e instanceof TypeError) {
        reached(false);
        continue;
      }
      return void start({ words: say(e) });
    }
    if (opened !== here.turn) return;
    if (record.state !== 'reading') {
      mine.note(record);
      answered(id);
      try {
        return void (await render(record, true));
      } catch (e) {
        if (opened !== here.turn) return;
        if (!(e instanceof TypeError)) return void start({ words: say(e) });
        reached(false);
        continue;
      }
    }
    draw(record);
  }
}
