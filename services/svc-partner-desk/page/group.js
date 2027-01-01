/** The leader's group: what they earned, how each day was paid, how far their members are, and the message that brings them over. */
import { bringIn } from './crew.js';
import { dayBook } from './day-book.js';
import { bars, climb, fileOf, firstCount, firstDay, wrong } from './days.js';
import { Lens, Mark, T, cash, clock, day, dollars, draws, exact, figure, h, many, put, rough, short, soon, utc } from './kit.js';
import { go, lines, reach, toTheName } from './page.js';
import { person, store } from './person.js';
import { D, ONE, api, exchange, inApp, isPractice, now } from './service.js';
import { Act, AllOf, DAY, HOUR, KV, Pane, Press, Sheet, after, cents, copy, linkFor, state, tell, toast, today } from './shared.js';
import { notTraded } from './way.js';

const RESULT = {
  matched: ['Matched', 'good'],
  mismatch: ['Does not add up', 'bad'],
  not_checkable: ['Not checkable', 'bad'],
  fee_missing: ['An order without the agreed fee', 'bad'],
};
/** The three steps to a first trade, as a leader can post them. They are the slow part, so the message says so. */
const STEPS = (desk) =>
  inApp()
    ? `How to trade with us, in three steps:\n1. Open my link: ${linkFor(desk)}\n2. Sign up. The app makes you a wallet that only you hold.${isPractice() ? ' The money in it isn’t real, so pay nothing in.' : ''}\n3. Join with one signature, and make your first trade.\n\nI see a number instead of you, how far you are and about what you bring in. Not who you are, and not which trades.`
    : isPractice()
      ? `How to try it with us, in three steps:\n1. Open my link: ${linkFor(desk)}\n2. The page makes you a wallet, with $5,000 in it that isn’t real. Pay nothing in.\n3. Sign the fee, at most ${desk.terms.maximumFeePercent}, and make your first trade.\n\nI see a number instead of you, how far you are and about what you bring in. Not who you are, and not which trades.`
      : `How to trade with us, in three steps:\n1. Make a wallet that only you hold, for example Rabby or MetaMask.\n2. This is a beta, and the money in it isn’t real: the dollars for it come from app.hyperliquid-testnet.xyz, which gives them only to a wallet that has used the real exchange before. Don’t pay anything in for this.\n3. Open my link and sign the fee, at most ${desk.terms.maximumFeePercent}: ${linkFor(desk)}\n\nI see a number instead of you, how far you are and about what you bring in. Not who you are, and not which trades.`;
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
/** Tells one post of a leader from another. It says nothing, and it is no secret. */
const newMark = () => [...crypto.getRandomValues(new Uint8Array(4))].map((x) => LETTERS[x % LETTERS.length]).join('');
export function makeGroup() {
  const r = Object.fromEntries(
    [
      'label',
      'fig',
      'sub',
      'month',
      'last',
      'lastDay',
      'lastName',
      'today',
      'todayWhen',
      'part',
      'partSub',
      'names',
      'wayRows',
      'really',
      'letter',
      'paidRows',
      'paidTube',
      'paidEdit',
      'note',
      'nowNote',
    ].map((k) => [k, h('span')]),
  );
  const climbBox = h('div', { role: 'group', 'aria-label': 'What you earned in all, day by day' }),
    barBox = h('div', { role: 'group', 'aria-label': 'Each day, held against what the exchange credited' }),
    posts = h('div.list'),
    members = h('div.list'),
    readAll = dayBook({ api, now });
  let aside,
    desk,
    days = [],
    mark = newMark(),
    editing = false,
    room = 0;
  const lastDay = () => days.at(-1)?.date ?? null,
    chosen = () => state.day ?? lastDay() ?? today();
  const pickDay = (date) => {
    state.day = date === lastDay() ? null : date;
    draw();
    really();
  };
  /** What the exchange credited on all these days. Null as soon as one of them was not read: a part of it would look like a payment that is missing. */
  const credited = () => {
    const all = days.flatMap((d) => d.view.recipients.map((x) => x.credited));
    return all.includes(null) ? null : all.reduce((a, x) => a + D.of(x), 0n);
  };
  /** Where the first day that is counted begins: with the link, or with today if nobody traded before it. */
  const firstFrom = () => {
    const begun = Date.parse(today()),
      isCounted = desk.closeToday ? desk.closeToday.next === today() : now() >= begun + HOUR;
    return Math.max(Date.parse(desk.openedAt), isCounted ? begun : begun - DAY);
  };
  const drawClimb = draws(climbBox, (w, y) => {
    if (!desk) return [];
    const all = D.of(desk.earned.total),
      sum = days.reduce((a, d) => a + D.of(d.exact), 0n),
      base = cents(all - sum),
      about = desk.earned.today.about,
      there = credited();
    if (!days.length) return firstDay({ from: firstFrom(), now: now() })(w, y);
    return [
      T(0, 9, 'All of it, day by day'),
      climb({
        days,
        base,
        credited: there === null ? null : base + cents(there),
        said: there === null ? '' : `${exchange(true)} credited ${cash(there)}${base ? ` on these ${days.length} days` : ''}`,
        soon: about ? Number(about) : null,
        light: state.lit ?? chosen(),
        slots: Math.max(6, days.length + 1),
      })(w, y),
    ];
  });
  const drawBars = draws(barBox, (w, y) =>
    desk
      ? bars({
          days: days.slice(-14),
          now: lastDay() === today() ? null : { date: today(), about: desk.earned.today.about ? Number(desk.earned.today.about) : null },
          on: chosen(),
          pick: pickDay,
          hover: (date) => {
            state.lit = date;
            drawClimb();
          },
        })(w, y)
      : [],
  );
  const draw = () => {
    drawClimb();
    drawBars();
  };
  const closes = () => soon(Date.parse(after(today())) + HOUR, now());
  /** A day is a UTC day for everybody, because the exchange counts by it. Whoever lives by another clock reads when that is. */
  const runs = () => {
    const at = clock(Date.parse(today()));
    return at === '00:00' ? '' : ` A day runs from ${at} to ${at} on your clock.`;
  };
  /**
   * Just after midnight UTC the day before can still be open. The service says which day a press closes, and the press says the same: not
   * "yesterday", because for most readers that day ended this morning.
   */
  const isToday = () => desk.closeToday.next === today();
  const which = () => (isToday() ? 'today' : `the day that ended at ${clock(Date.parse(today()))}`);

  /**
   * Where the money isn't real, nobody waits for the night: the day so far is closed by hand, by the same count. It works once a day for each
   * group, so nobody spends it on an empty day by accident: whoever hasn't bought on the member's side in this browser is asked first.
   */
  async function closeNow() {
    const id = desk.id,
      day_ = which();
    if (isToday() && !hasBought()) {
      const answer = await Sheet({
        title: 'Has anybody bought yet?',
        raw: 'You can close a day by hand once. Whatever is traded later is counted when the day is over. So let a member buy something first.',
        yes: inApp() ? 'Not yet' : 'Go to the member’s side',
        no: 'Close it now',
      });
      if (answer === null) return;
      if (answer === 'yes') return inApp() ? undefined : void go('member', { code: desk.inviteCode });
    }
    put(nowPress, `Closing ${day_}…`);
    const here = visit,
      begun = await api('POST', `/v1/desks/${id}/close-today`, {}),
      at = `/v1/desks/${id}/statement?from=${begun.from.slice(0, 10)}&to=${after(begun.from.slice(0, 10))}`;
    // An order without an answer is waited for. The service goes on by itself, and this only looks.
    let v = begun,
      until = begun.waitsUntil;
    while (v.state !== 'closed') {
      put(r.nowNote, waits(until));
      await new Promise((ok) => setTimeout(ok, 1_500));
      if (here !== visit) return;
      v = await api('GET', at);
      if (v.state !== 'closed' && isToday()) until = (await api('GET', `/v1/desks/${id}`)).closeToday?.waitsUntil ?? null;
    }
    if (here !== visit) return;
    state.day = null;
    await update();
  }
  /** What a close waits for, and for how long. `until`: by then it's certain what became of an order that has no answer yet. Null: there is none. */
  const waits = (until) =>
    until === null
      ? 'It’s being counted. That goes on by itself.'
      : now() < Date.parse(until)
        ? `The exchange hasn’t answered about an order yet, so it’s waited for and nothing gets lost. By ${clock(until)} it’s certain what became of it.`
        : 'The exchange still hasn’t answered about an order. That takes longer than usual. It goes on by itself, and the pay stands here then.';
  let visit = 0,
    busy = false;
  const nowErr = h('div'),
    nowPress = Act(
      'Close today now',
      async () => {
        busy = true;
        try {
          await closeNow();
        } finally {
          busy = false;
          if (desk) byHand();
        }
      },
      nowErr,
      '.main-do.slim',
    );
  /** Whether somebody bought on the member's side in this browser since a day was last counted. */
  const hasBought = () => (store.get(`bought.${desk.id}`) ?? 0) > Math.max(0, ...days.map((d) => Date.parse(d.view.to)));
  const COUNT = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'],
    count = (n) => COUNT[n] ?? String(n);
  /**
   * One person alone sees a full group: others who aren't real join and trade. Six for each group, once and for all: the service knows who is in,
   * also after this page was closed halfway, and lets nobody in a second time.
   */
  async function fill() {
    const {
      id,
      inviteCode,
      madeUp: { in: before, free },
    } = desk;
    busy = nowPress.disabled = tryIt.disabled = true;
    put(nowErr);
    try {
      await bringIn(inviteCode, free, (n) => {
        if (n) store.set(`bought.${id}`, now());
        if (desk?.id === id) put(r.nowNote, `They join and trade: ${before + n} of ${before + free.length} are through…`);
      });
      store.set(`bought.${id}`, now());
    } catch (e) {
      tell(nowErr, e);
    } finally {
      busy = nowPress.disabled = tryIt.disabled = false;
      if (desk) byHand();
      void update();
    }
  }
  const Fill = () => {
    const { in: here, free } = desk.madeUp ?? { in: 0, free: [] };
    // Made-up people trade on this page, and members of a group in the app don't.
    if (inApp() || !free.length) return null;
    return [
      here ? ` ${count(here)} made-up ${here > 1 ? 'people are' : 'person is'} in: ` : ' Or see a full group: ',
      h(
        'button.text',
        { type: 'button', onclick: () => void fill() },
        here ? `let the other ${count(free.length).toLowerCase()} join too` : 'let six made-up people join and trade',
      ),
    ];
  };
  const tryIt = Press('Join it as a member', () => go('member', { code: desk.inviteCode }), '.main-do.slim');
  /** What a leader can do about today, and what they did. Only where the money isn't real: the service offers it, and refuses it everywhere else. */
  function byHand() {
    const is = desk.closeToday;
    r.now.hidden = is === null;
    if (is === null || busy) return;
    nowPress.hidden = is.state !== 'ready';
    // Nothing to count yet, as far as this browser knows: then the next step is the member's, and closing stands behind it.
    const isNext = is.state === 'ready' && isToday() && !hasBought();
    // In the app a leader can't join their own group.
    tryIt.hidden = !isNext || inApp();
    nowPress.className = isNext && !inApp() ? 'press quiet' : 'main-do slim';
    put(nowPress, isToday() ? 'Close today now' : `Close ${which()}`);
    put(
      r.nowNote,
      is.state === 'closed'
        ? [
            `You closed today at ${clock(is.upTo)}. What’s traded after that is counted when the day is over, about ${closes()}. To see it once more now, `,
            h('button.text', { type: 'button', onclick: toTheName }, 'make another group'),
            '.',
          ]
        : is.state === 'closing'
          ? waits(is.waitsUntil)
          : isNext
            ? inApp()
              ? 'Once a member traded, close the day and read your pay.'
              : ['Try it all here: join and buy something, then come back, close the day and read your pay.', Fill()]
            : !isToday()
              ? `Whatever was traded before ${clock(Date.parse(today()))} is in it. A new day has begun, and it can be closed after this one.`
              : desk.madeUp?.in && !desk.madeUp.free.length
                ? `${count(desk.madeUp.in)} made-up people are in. Close the day to read what they brought you.`
                : ['The money isn’t real here, so you don’t have to wait until the day is over.', Fill()],
    );
  }

  /** The days this page looks at: the last 31. */
  const span = (d) => {
    const opened = Math.floor(Date.parse(d.openedAt) / DAY),
      // Where a day can be closed by hand, today and yesterday can be closed before their hour.
      last = d.closeToday === null ? Math.floor((now() - HOUR - 60_000) / DAY) - 1 : Math.floor(now() / DAY);
    return { first: Math.max(opened, last - 30), last };
  };
  async function update() {
    if (state.room !== 'group' || !state.desk || !person.wallet) return;
    const id = state.desk,
      mine = ++room;
    let found;
    try {
      found = await readAll(id, span, () => mine === room);
    } catch (e) {
      if (!person.wallet || mine !== room) return;
      reach(false);
      r.now.hidden = true;
      if (!desk) {
        put(r.label, 'This can’t be read right now');
        put(r.sub, `${e.message} It’s tried again by itself. Your money doesn’t depend on it: Hyperliquid pays it, not this page.`);
      }
      return;
    }
    if (found === null || mine !== room || id !== state.desk || !person.wallet) return;
    reach(true);
    const d = found.desk;
    desk = d;
    days = found.days.map(({ date, view, first }) => ({
      date,
      exact: view.earned,
      v: cents(view.earned),
      result: view.result,
      wrong: wrong(view, first),
      view,
      first,
    }));
    const last_ = lastDay(),
      n = Math.max(days.length, d.earned.closedDays),
      t = d.earned.today,
      part = d.leaderPart,
      unread = days.filter((x) => x.result === 'not_checkable').length,
      off = days.filter((x) => x.result !== 'matched').length - unread,
      // Only the last 31 days are read here, so nothing is said about the ones before.
      them = n > days.length ? `the last ${days.length}` : 'them',
      how =
        off || unread
          ? [off && `${off} of ${them} ${off > 1 ? 'don’t' : 'doesn’t'} add up`, unread && `${exchange()} couldn’t be read for ${unread}`]
              .filter(Boolean)
              .join(', ')
          : n > days.length
            ? `${them} match${days.length > 1 ? '' : 'es'} ${exchange()}`
            : n > 1
              ? `every one matches ${exchange()}`
              : `and it matches ${exchange()}`;
    put(r.label, h('b', null, d.name), n ? ` earned since ${day(d.openedAt.slice(0, 10))}` : ', since today');
    put(r.fig, figure(d.earned.total));
    byHand();
    put(
      r.sub,
      !n
        ? `Counted when the day closes, about ${soon(firstCount(firstFrom()), now())}`
        : `${n} day${n > 1 ? 's' : ''} closed${days.length ? `, ${how}` : ''}${fromMadeUp(d.earned)}`,
    );
    r.monthBox.hidden = d.earned.month === d.earned.total;
    put(r.month, cash(d.earned.month));
    const soFar = last_ === today() ? days.at(-1) : null;
    r.lastBox.hidden = !last_ || soFar !== null;
    if (last_) {
      put(r.last, cash(days.at(-1).exact));
      put(r.lastName, after(last_) === today() ? 'Yesterday' : day(last_));
      put(
        r.lastDay,
        { matched: 'closed, matched', mismatch: 'closed, doesn’t add up', not_checkable: 'closed, couldn’t be checked' }[
          days.at(-1).result
        ] ?? 'closed',
      );
    }
    put(r.today, soFar ? cash(soFar.exact) : t.about ? `about ${rough(t.about)}` : 'not yet');
    put(r.todayWhen, soFar ? `closed, up to ${clock(soFar.view.to)}` : t.about ? `up to ${clock(t.until)}` : 'counted when it closes');
    put(r.part, part?.sharePercent ?? '–');
    put(r.partSub, part?.until ? `until ${day(part.until)} ${new Date(part.until).getFullYear()}` : 'of the app fee');
    way();
    people();
    really();
    bring();
    if (!editing) paid();
    barBox.classList.toggle('none', !days.length && !t.about);
    draw();
    lines(d);
    const me = await api('GET', '/v1/me').catch(() => null);
    if (me && mine === room) names(me);
  }

  /** What of a sum came from people who aren't real. It stands beside every sum that they are in. */
  const fromMadeUp = ({ total, madeUp }) =>
    D.of(madeUp) === 0n ? '' : madeUp === total ? '. All of it is from made-up people' : `. ${cash(madeUp)} of it is from made-up people`;
  /** From the link to a first trade: how many are how far, and what the next step asks of them. Counts for the whole group, nobody by themselves. */
  function way() {
    const g = desk.group,
      made = desk.members.filter((m) => m.here && m.madeUp),
      // Nobody can remind a made-up person, so the steps that are left are only those of real ones.
      real = {
        toSign: g.members - g.feeSigned - made.filter((m) => !m.feeSigned).length,
        ready: g.feeSigned - g.trading - made.filter((m) => m.feeSigned && !m.trades).length,
      },
      more = (n, one, many_) => (n === 1 ? one : many_.replace('#', n)),
      rows = [
        [
          g.members,
          'joined',
          made.length
            ? made.length === g.members
              ? 'All of them are made up.'
              : `${made.length} of them ${made.length > 1 ? 'are' : 'is'} made up.`
            : inApp()
              ? 'They join and trade in the app.'
              : isPractice()
                ? 'They start with $5,000.'
                : g.members
                  ? 'The slow step is money at Hyperliquid.'
                  : 'The slow step. Give it days.',
          ['Copy the steps', () => copy(STEPS(desk), 'The three steps are copied. Paste them into your group.')],
        ],
        [
          g.feeSigned,
          'signed the fee',
          real.toSign ? more(real.toSign, '1 has it left.', '# have it left.') : 'One signature, it moves no money.',
          real.toSign > 0 && [
            'Copy a reminder',
            () =>
              copy(
                `You joined ${desk.name} and one step is left: sign the fee approval, at most ${desk.terms.maximumFeePercent}. It moves no money.\n${linkFor(desk)}`,
                'The reminder is copied.',
              ),
          ],
        ],
        [g.trading, 'trade', notTraded(desk.earned.closedDays, { feeSigned: g.trading + real.ready, trading: g.trading })],
      ],
      max = Math.max(1, ...rows.map((x) => x[0]));
    put(
      r.wayRows,
      rows.map(([n, what, note, act]) =>
        h(
          `div.way-row${n ? '' : '.none'}`,
          null,
          h('b', null, many(n)),
          h('span.what', null, what),
          h('i.share', null, n ? h('i', { style: `width:${(n / max) * 100}%` }) : null),
          h('span.note', null, note),
          act ? Press(act[0], act[1]) : h('span'),
        ),
      ),
    );
    // What this browser posted, and what the service counted for each mark, also for posts from another browser.
    const counted = new Map(desk.joinedFrom.map((x) => [x.trade, x.joined])),
      mine = store.get(`posts.${desk.id}`) ?? [];
    const list = [
      ...mine.map((x) => ({ ...x, joined: counted.get(x.id) ?? 0 })).reverse(),
      ...desk.joinedFrom.filter((x) => !mine.some((k) => k.id === x.trade)).map((x) => ({ id: x.trade, at: null, joined: x.joined })),
    ];
    put(
      posts,
      list.length
        ? list.map((x) =>
            h(
              'button.item.row',
              {
                type: 'button',
                'aria-label': x.id ? `Copy post ${x.id} again` : 'Copy your link',
                onclick: () => copy(words(x.id), 'The message is copied. Paste it into your group.'),
              },
              h('span.p-at', null, x.at ? [day(x.at), h('small', null, clock(x.at))] : '–'),
              Mark('link'),
              h(
                'span.name',
                null,
                x.id ? `Post ${x.id}` : 'Your link by itself',
                x.at ? h('small.phone-only', null, `${day(x.at)}, ${clock(x.at)}`) : null,
              ),
              h('span.n.p-in', null, x.joined ? String(x.joined) : '–'),
            ),
          )
        : Empty('Nothing posted yet.', 'Copy your message. Each copy has a mark of its own, so you see how many came by which post.'),
    );
    const came = desk.joinedFrom.reduce((n, x) => n + x.joined, 0),
      by = came - (counted.get(null) ?? 0);
    put(r.best, by ? `${by} of ${came} came by a post` : '');
    r.postHead.hidden = !list.length;
  }
  const Empty = (b, t) => h('div.empty', null, h('b', null, b), t ? h('span', null, t) : null);

  function people() {
    const list = [...desk.members].sort(
        (a, b) =>
          Number(b.here) - Number(a.here) ||
          // Whoever is real stands first.
          Number(a.madeUp) - Number(b.madeUp) ||
          Number(b.broughtAbout ?? 0) - Number(a.broughtAbout ?? 0) ||
          b.feeSigned - a.feeSigned ||
          a.member - b.member,
      ),
      keep = members.scrollTop,
      most = Math.max(1, ...list.map((m) => Number(m.broughtAbout ?? 0))),
      few = desk.group.members < 5,
      gone = list.filter((m) => !m.here).length,
      made = list.filter((m) => m.here && m.madeUp).length;
    put(
      members,
      list.map((m) => {
        const at = !m.here ? 0 : m.trades ? 3 : m.feeSigned ? 2 : 1;
        return h(
          `div.item${m.here ? '' : '.gone'}${m.madeUp ? '.made' : ''}`,
          { 'data-member': String(m.member) },
          h('span.name', null, `Member ${m.member} `, m.madeUp ? h('small', null, 'made up') : null),
          h(
            'span.state',
            null,
            h(
              'i.far',
              { 'aria-hidden': 'true' },
              [1, 2, 3].map((k) => h(k <= at ? 'i.on' : 'i')),
            ),
            !m.here ? 'left' : ['', 'joined', 'fee signed', 'trades'][at],
          ),
          h('i.share', null, Number(m.broughtAbout ?? 0) ? h('i', { style: `width:${(Number(m.broughtAbout) / most) * 100}%` }) : null),
          h('span.n.m-mine', null, rough(m.broughtAbout)),
        );
      }),
      few
        ? Array.from({ length: 5 - desk.group.members }, (_, i) =>
            h(
              'div.item.open-place',
              null,
              h('span.name', null, `Member ${desk.members.length + 1 + i}`),
              h('span.state', null, h('i.far', { 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), 'open'),
              h('i.share'),
              h('span.n.m-mine', null, '–'),
            ),
          )
        : null,
      few && !desk.earned.today.about
        ? h(
            'div.few',
            null,
            h('b', null, isPractice() ? 'From five on, today gets a number too' : 'Today gets no number before it closes'),
            h(
              'p',
              null,
              `${
                isPractice()
                  ? 'With fewer than five people trading on a day, it would show what one of them did. On the real exchange it never gets one.'
                  : 'It would show what somebody just did.'
              } So today is counted when it closes, about ${closes()}, to the last decimal.`,
            ),
          )
        : null,
    );
    members.classList.toggle('small', few);
    members.scrollTop = keep;
    requestAnimationFrame(below);
    put(
      r.many,
      desk.group.members
        ? `${desk.group.members} here${made ? `, ${made} made up` : ''}${gone ? `, ${gone} left` : ''}`
        : 'next count at ' + clock(Math.ceil(now() / HOUR) * HOUR),
    );
  }

  // The list ends at the pane's edge: say how many stand below it.
  function below() {
    const end = members.getBoundingClientRect().bottom,
      n =
        innerWidth > 1180
          ? [...members.querySelectorAll('[data-member]')].filter((x) => x.getBoundingClientRect().bottom > end + 8).length
          : 0;
    r.below.hidden = !n;
    if (n) put(r.below, `${n} more`);
  }
  members.addEventListener('scroll', below, { passive: true });
  new ResizeObserver(below).observe(members);

  function names(me) {
    if (me.desks.length < 2 || r.names.dataset.of === `${state.desk} ${me.desks.length}`) return;
    r.names.dataset.of = `${state.desk} ${me.desks.length}`;
    put(
      r.names,
      Lens(
        me.desks.map((x) => [x.id, x.name]),
        state.desk,
        (x) => {
          state.desk = x;
          state.day = null;
          store.set(`desk.${person.wallet.address}`, x);
          update();
        },
        'Your groups',
      ),
    );
  }

  function really() {
    const date = chosen(),
      k = days.findIndex((d) => d.date === date),
      x = days[k],
      list = [...new Set([...days.map((d) => d.date), today()])],
      at = list.indexOf(date),
      step = (by) => {
        const to = list[at + by];
        return h(
          'button.x',
          {
            type: 'button',
            style: '--bh:24px;--bp:0',
            'aria-label': by < 0 ? 'The day before' : 'The day after',
            disabled: !to,
            onclick: () => to && pickDay(to),
          },
          Mark(by < 0 ? 'back' : 'go'),
        );
      };
    put(r.daySteps, step(-1), h('b', null, date === today() ? 'today' : day(date)), step(1));
    const acts = h(
        'div.acts',
        null,
        isPractice()
          ? null
          : Press('Claim at Hyperliquid', () => open('https://app.hyperliquid-testnet.xyz/referrals', '_blank', 'noreferrer')),
        days.length ? Press('Save all days', save) : null,
      ),
      claim = h(
        'p.small.said',
        { style: 'margin-top:8px' },
        isPractice()
          ? 'On the real exchange it waits under your payout address until you claim it there, with that wallet. INTAFACED never holds it.'
          : 'Hyperliquid holds it under your payout address until you claim it there, with that wallet. INTAFACED never holds it. As long as this is a beta, it isn’t real money.',
      );
    if (!x) {
      // today, and it is still running
      const t = desk.earned.today;
      put(
        r.really,
        h(
          'div.kv',
          null,
          h('span', null, t.about ? `So far, up to ${clock(t.until)}` : 'So far'),
          h('b', null, t.about ? `about ${rough(t.about)}` : 'no number yet'),
        ),
        h('div.state-is', null, h('i.dot'), 'Still running'),
        h(
          'p.said',
          null,
          `${t.about ? 'It moves once an hour. ' : !isPractice() ? '' : `Once five of your members traded, today gets a rounded number too, at each full hour. ${desk.madeUp?.in ? 'Made-up people don’t count for that. ' : ''}`}The exact amount stands here when the day closes, about ${closes()}, next to what ${exchange()} credited.${runs()}`,
        ),
        acts,
        claim,
      );
      return;
    }
    const v = x.view,
      one = v.recipients.length === 1,
      [word, good] = RESULT[v.result] ?? ['Not certain yet', ''];
    put(
      r.really,
      v.recipients.map((c) => [
        one ? null : h('p.small', { style: 'margin-top:6px' }, c.address === desk.leader ? 'You' : short(c.address)),
        h('div.kv', null, h('span', null, 'The trades add up to'), h('b', null, exact(c.earned, 7))),
        D.of(c.madeUp) === 0n ? null : h('div.kv', null, h('span', null, 'Of it from made-up people'), h('b', null, exact(c.madeUp, 7))),
        h(
          'div.kv',
          null,
          h('span', null, `${exchange(true)} credited`),
          h('b', null, c.credited === null ? 'not read' : exact(c.credited, 7)),
        ),
        h(
          'div.kv.sum',
          null,
          h('span', null, 'Difference'),
          h('b', { class: c.result === 'mismatch' ? 'down' : '' }, c.difference === null ? '–' : exact(c.difference, 7)),
        ),
      ]),
      h(`div.state-is${good === 'bad' ? '.bad' : ''}`, null, h(`i.dot.${good}`), word),
      x.wrong?.kind === 'late'
        ? h(
            'p.said',
            null,
            h('b', null, `${x.wrong.line}. `),
            `When the day closed first, it didn’t add up. What was missing turned up later, and on ${day(v.versions.at(-1).closedAt)} the day was closed again.`,
          )
        : null,
      one
        ? h('p.said', null, v.recipients[0].words)
        : v.recipients.map((c) => h('p.small.said', { style: 'margin-top:4px' }, `${short(c.address)}: ${c.words}`)),
      v.recipients.map((c) => c.next && h('p.said', { style: 'margin-top:5px' }, h('b', null, 'What to do: '), c.next)),
      acts,
      claim,
    );
  }
  function save() {
    const a = h('a', {
      href: URL.createObjectURL(new Blob([fileOf(days.map((d) => d.view))], { type: 'text/csv' })),
      download: `${desk.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${days[0].date}-to-${lastDay()}.csv`,
    });
    a.click();
    toast('The file is in your downloads.');
  }

  const ours = () => desk.terms.recipients.reduce((sum, x) => sum + D.of(x.perThousandDollars), 0n);
  const words = (post) =>
    `We trade our crypto through ${desk.name} now: ${linkFor(desk, post)}\n\nYou trade from your own wallet ${inApp() ? 'in INTAFACED’s app' : 'at Hyperliquid'}. I can’t touch your money or trade for you.\nThe app fee is ${desk.terms.feePercent}: ${dollars(desk.terms.feePerThousandDollars)} for every $1,000, on top of Hyperliquid’s own fee. ${dollars(ours())} of it comes to ${desk.terms.recipients.length === 1 ? 'me' : 'us'}.\n${desk.ledBy ? `The page says that ${desk.ledBy} leads the group. That’s me.` : `Before you sign, check that the page shows this whole address, mine: ${desk.leader}`}`;
  const bring = () => put(r.letter, words(mark));
  function post() {
    copy(words(mark), 'The message is copied. Paste it into your group.');
    store.set(`posts.${desk.id}`, [...(store.get(`posts.${desk.id}`) ?? []), { id: mark, at: utc(now()) }].slice(-50));
    mark = newMark();
    bring();
    way();
  }
  function paid() {
    const t = desk.terms;
    put(
      r.paidTube,
      t.recipients.map((x, i) => h(i ? 'i.two' : 'i', { style: `flex-grow:${x.share}` })),
      h('i.three', { style: `flex-grow:${100_000 - t.recipients.reduce((a, x) => a + x.share, 0)}` }),
    );
    r.paidTube.className = 'tube';
    put(
      r.paidRows,
      t.recipients.map((x) =>
        KV([x.address === desk.leader ? 'You, ' : '', h('code', { title: x.address }, short(x.address))], x.sharePercent),
      ),
      KV('INTAFACED', D.say(100n * ONE - t.recipients.reduce((a, x) => a + D.of(x.sharePercent.slice(0, -1)), 0n)) + '%'),
    );
    r.paidRows.append(desk.leaderPart?.notice ? h('p.small', { style: 'margin-top:5px' }, desk.leaderPart.notice) : '');
    r.paidRows.style.cssText = 'display:block;margin-top:8px';
    put(r.paidEdit, Press('Share it with somebody', edit));
    r.paidEdit.style.cssText = 'display:block;margin-top:7px';
  }
  function edit() {
    editing = true;
    aside.classList.add('editing');
    const err = h('div'),
      rows = h('div.edit'),
      add = (a = '', p = '') => {
        const x = h(
          'div.row2',
          null,
          h('div.field', null, h('input', { value: a, placeholder: '0x…', spellcheck: 'false', 'aria-label': 'Payout address' })),
          h('div.field.right', null, h('input', { value: p, inputmode: 'decimal', 'aria-label': 'Percent' }), '%'),
          h('button.x', { type: 'button', style: '--bh:28px;--bp:0', 'aria-label': 'Remove', onclick: () => x.remove() }, Mark('shut')),
        );
        rows.append(x);
      };
    desk.terms.recipients.forEach((x) => add(x.address, x.sharePercent.slice(0, -1)));
    add();
    const save_ = Act(
      'Save',
      async () => {
        const recipients = [...rows.children]
          .map((x) => [...x.querySelectorAll('input')].map((i) => i.value.trim()))
          .filter(([a]) => a)
          .map(([address, p]) => {
            if (!/^\d{1,3}(\.\d{1,3})?$/.test(p)) throw new Error(`“${p}” is not a percentage with at most 3 decimals.`);
            return { address, share: Number(D.say(D.of(p) * 1000n)) };
          });
        await api('POST', `/v1/desks/${desk.id}/splits`, { recipients });
        editing = false;
        aside.classList.remove('editing');
        toast(
          inApp()
            ? 'Saved. Each member stays on the old split until they agree to the new one.'
            : 'Saved. Your members see the new terms and have to accept them before their next order.',
        );
        update();
      },
      err,
      '.main-do.slim',
    );
    put(
      r.paidEdit,
      rows,
      h(
        'p.small',
        { style: 'margin:8px 0' },
        `Up to 5 addresses, together at most ${desk.leaderPart?.sharePercent ?? 'what is set'}. ${inApp() ? 'Each member stays on the old split until they agree to the new one.' : 'Every member has to accept a new split before their next order.'} Orders already made keep the old one.`,
      ),
      h(
        'div.acts',
        null,
        Press('Cancel', () => {
          editing = false;
          aside.classList.remove('editing');
          paid();
        }),
        save_,
      ),
      err,
    );
  }
  const Side = (name, value, small) => h('div.side-fig', null, h('span', null, name), h('b', null, value), h('small', null, small));
  const el = h(
    'main.group-room',
    null,
    h(
      'section.pane.hero',
      { 'data-pane': '' },
      h(
        'div.h-head',
        null,
        h(
          'div',
          null,
          h('h1', null, r.label),
          h('strong.fig', null, r.fig),
          h('p', null, r.sub),
          (r.now = h('div.close-now', { hidden: true }, tryIt, nowPress, h('p', null, r.nowNote), nowErr)),
        ),
        h('div.names', null, r.names),
        (r.monthBox = Side('This month', r.month, 'closed days')),
        (r.lastBox = Side(r.lastName, r.last, r.lastDay)),
        Side('Today', r.today, r.todayWhen),
        Side('Your part', r.part, r.partSub),
      ),
      h('div.h-two', null, climbBox, barBox),
    ),
    h(
      'div.col',
      null,
      Pane('.way', 'From your link to their first trade', null, h('div.body', null, r.wayRows)),
      Pane(
        '.posts',
        'What you posted',
        (r.best = h('span.dim')),
        (r.postHead = h(
          'div.head-row',
          null,
          h('span.p-at', null, 'when'),
          h('span.name', { style: 'padding-left:28px;color:inherit' }, 'your post'),
          h('span.n.p-in', null, 'joined'),
        )),
        posts,
        AllOf(),
      ),
    ),
    Pane(
      '.members',
      'Your members',
      (r.many = h('span.dim')),
      (r.memberHead = h(
        'div.head-row',
        null,
        h('span.name', { style: 'color:inherit' }, 'who'),
        h('span.state', { style: 'font-size:11px' }, 'how far'),
        h('i.share.no'),
        h('span.n.m-mine', { style: 'color:inherit;font-weight:inherit' }, 'brought about'),
      )),
      members,
      AllOf(),
      (r.below = h('button.press.quiet.below', {
        type: 'button',
        hidden: true,
        onclick: () => members.scrollTo({ top: members.scrollHeight, behavior: 'smooth' }),
      })),
      (r.note = h(
        'p.still',
        null,
        'Rounded, and only from closed days. You don’t see who they are or which trades they make, and they are told so before they join.',
      )),
    ),
    (aside = h(
      'div.aside',
      null,
      Pane('.really', 'Is it really paid?', (r.daySteps = h('span.day-steps')), h('div.body', null, r.really)),
      Pane(
        '.bring',
        'Bring them over',
        null,
        h(
          'div.body',
          null,
          h('div.letter', null, r.letter),
          h(
            'div.acts',
            null,
            Press('Copy the message', post, '.main-do.slim'),
            Press('See your invitation', () => go('member', { code: desk.inviteCode })),
          ),
        ),
      ),
      Pane('.who-paid', 'Who is paid', null, h('div.body', null, r.paidTube, r.paidRows, r.paidEdit)),
    )),
  );
  // A link into the app carries no mark of a post, so there is nothing to count by post.
  if (inApp()) el.querySelector('.posts').remove();
  for (const f of [climbBox, barBox])
    f.addEventListener('pointerleave', () => {
      if (state.lit) {
        state.lit = null;
        drawClimb();
      }
    });
  return {
    el,
    update,
    leave: () => {
      room += 1;
      visit += 1;
    },
    show: async () => {
      editing = false;
      aside.classList.remove('editing');
      if (desk?.id !== state.desk) {
        desk = undefined;
        days = [];
      }
      await update();
    },
  };
}
