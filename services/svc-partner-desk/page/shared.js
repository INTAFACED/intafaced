/** What more than one room uses: the state of the page, its panes and presses, signing in, and what a member and a leader may do. */
import { h, put, s, short, utc } from './kit.js';
import { go, root } from './page.js';
import { browserWallet, comeBack, hasBrowserWallet, lyingHere, madeWallet, person, signIn, signOut, slotOf } from './person.js';
import { D, isPractice, now } from './service.js';

export const HOST = location.host,
  DAY = 86_400_000,
  HOUR = 3_600_000;
/** `desk`: the group that is led here. `group`: the one whose member is looked at. */
export const state = { room: 'beside', desk: null, group: null, part: 60_000, day: null, lit: null, invite: null, post: null };
export const cents = (v) => Number(D.say(typeof v === 'bigint' ? v : D.of(v)));
export const today = () => utc(now()).slice(0, 10),
  after = (d) => utc(Date.parse(d) + DAY).slice(0, 10);

export const toast = (words) => {
  document.querySelector('.toast')?.remove();
  const t = h('div.toast', { role: 'status' }, words);
  root.append(t);
  setTimeout(() => t.remove(), 2600);
};
export async function copy(text, words) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const a = h('textarea', { style: 'position:fixed;opacity:0' });
    a.value = text;
    document.body.append(a);
    a.select();
    document.execCommand('copy');
    a.remove();
  }
  toast(words);
}
export const Pane = (cls, title, beside, ...kids) =>
  h(
    `section.pane${cls}`,
    { 'data-pane': '' },
    title
      ? h('div.title', null, h('h2', null, title), beside ? (typeof beside === 'string' ? h('span.dim', null, beside) : beside) : null)
      : null,
    ...kids,
  );
export const KV = (name, value, cls = '') => h(`div.kv${cls}`, null, h('span', null, name), h('b', null, value));
export const Press = (words, onclick, cls = '.press.quiet') => h(`button${cls}`, { type: 'button', onclick }, words);
/** On a phone a long list begins short. */
export const AllOf = () =>
  h(
    'button.press.quiet.phone-only.all-of',
    {
      type: 'button',
      onclick: (e) => {
        e.currentTarget.previousSibling.classList.add('all');
        e.currentTarget.remove();
      },
    },
    'Show all of them',
  );
/** Says what went wrong, if there is anything to say, and on a phone brings it out from under the press at the foot. */
export const tell = (box, e) => {
  if (!e?.message) return;
  put(box, h('p.no', { role: 'alert', style: 'margin-top:9px' }, e.message));
  if (innerWidth <= 1180) box.scrollIntoView({ block: 'center', behavior: 'smooth' });
};
/** One press, one answer: what went wrong stands where it was pressed. */
export function Act(words, run, box, cls = '.main-do') {
  const b = h(
    `button${cls}`,
    {
      type: 'button',
      onclick: async () => {
        if (b.disabled) return;
        b.disabled = true;
        b.setAttribute('aria-busy', 'true');
        put(box);
        try {
          await run();
        } catch (e) {
          tell(box, e);
        } finally {
          b.disabled = false;
          b.removeAttribute('aria-busy');
        }
      },
    },
    words,
  );
  return b;
}
let open = null;
/** Closes the window that asks something, as if they had said no to it. Gives back whether one stood there. */
export const closeSheet = () => {
  const was = open;
  was?.(null);
  return was !== null;
};
/** A window that asks one thing. Gives back whether they said yes, no, or closed it. */
export function Sheet({ title, from = null, raw = null, rows = [], yes, no = 'Not now' }) {
  return new Promise((ok) => {
    const done = (answer) => {
        open = null;
        over.remove();
        removeEventListener('keydown', key);
        ok(answer);
      },
      key = (e) => e.key === 'Escape' && done(null);
    const sure = Press(yes, () => done('yes'), '.main-do');
    const over = h(
      'div.sheet-over',
      { onclick: (e) => e.target === over && done(null) },
      h(
        'div.sheet',
        { role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
        h('h3', null, title),
        from ? h('p.from', null, from) : h('div', { style: 'height:9px' }),
        raw ? h('div.raw', null, raw) : null,
        rows.map(([x, y]) => KV(x, y)),
        h(
          'div.acts',
          null,
          Press(no, () => done('no'), '.press.quiet'),
          sure,
        ),
      ),
    );
    open = done;
    root.append(over);
    addEventListener('keydown', key);
    sure.focus();
  });
}
/** The window of a wallet that was made in this browser: it says what is signed, and nothing happens without a yes. Any other wallet has its own. */
async function asks({ title, address, raw, rows, yes = 'Sign' }) {
  if ((await Sheet({ title, from: `${short(address)} on ${HOST}`, raw, rows, yes })) !== 'yes') throw new Error('');
}
/** The wallet of a side that lies in this browser. The first press makes it. */
const made = (side) => madeWallet(slotOf(side, state.group), asks);
/** Whoever has a wallet here for this side is signed in with it, without a question. */
export const back = (side, deskId = null) => comeBack(side, deskId, asks);
/** The press that signs in and then does something, and beside it the way for somebody without a wallet. `side`: leader or member. */
export function Enter(words, side, run, box) {
  // A wallet made here leads or trades, never both: with the other one signed in, this press changes over.
  if (person.wallet && (person.wallet.own || person.wallet.side === side))
    return [
      Act(words, run, box),
      box,
      h(
        'p.small',
        { style: 'margin-top:11px' },
        `Signed in with ${short(person.wallet.address)}. `,
        h(
          'button.text',
          {
            type: 'button',
            onclick: async () => {
              await signOut();
              go(state.room);
            },
          },
          'Use another wallet',
        ),
      ),
    ];
  const own = Act(
    words,
    async () => {
      await signIn(await browserWallet());
      await run();
    },
    box,
  );
  const here = async () => {
    put(box);
    try {
      await signIn(made(side));
      put(box, h('p.small', { role: 'status', style: 'margin-top:9px' }, 'One moment…'));
      await run();
      put(box);
    } catch (e) {
      tell(box, e);
    }
  };
  if (isPractice()) {
    const mine = lyingHere(side, state.group);
    return [
      Act(
        words,
        async () => {
          await signIn(made(side));
          await run();
        },
        box,
      ),
      box,
      h(
        'p.small',
        { style: 'margin-top:11px' },
        mine
          ? `With your wallet in this browser, ${short(mine)}.`
          : 'The page makes you a wallet, with $5,000 in it that isn’t real. It lies in this browser only, so never send money to it.',
        hasBrowserWallet()
          ? [
              ' Or ',
              h(
                'button.text',
                {
                  type: 'button',
                  onclick: () =>
                    browserWallet()
                      .then(signIn)
                      .then(run)
                      .catch((e) => tell(box, e)),
                },
                'use your own',
              ),
              '.',
            ]
          : null,
      ),
    ];
  }
  return [
    own,
    box,
    h(
      'p.small',
      { style: 'margin-top:11px' },
      hasBrowserWallet() ? 'Or only look around, ' : 'No wallet in this browser? ',
      h('button.text', { type: 'button', onclick: here }, 'use one made here'),
      '. It lies in this browser only, so never send money to it.',
    ),
  ];
}
/** The link into a group. With the mark of a post, the leader sees how many came by that post. */
export const linkFor = (desk, post) => `${location.origin}/#invite=${desk.inviteCode}${post ? `&post=${post}` : ''}`;

/** What a leader is told about somebody, said once and drawn as it stands in the leader's list. Two sentences: what they see, and what nobody can hide. */
/** Who leads, by the name they wrote. It is the leader who sees something, never the group. */
export const Leader = (group) => group.ledBy ?? 'Your leader';
/** The service's own sentence, with the leader's name in it. */
export const Told = (group) =>
  group.terms.words.find((w) => w.startsWith('Your leader sees'))?.replace('Your leader', Leader(group)) ?? null;
export const AsSeen = (group) =>
  h(
    'div.as-seen',
    null,
    h('small', null, `All ${group.ledBy ?? 'your leader'} sees of a member:`),
    h(
      'div.item',
      null,
      h('span.name', null, 'Member 7'),
      h('span.state', null, h('i.far', { 'aria-hidden': 'true' }, h('i.on'), h('i.on'), h('i.on')), 'trades'),
      h('span.n', null, 'about $12'),
    ),
  );
/** Who can do what. The question every member has, in one picture. */
export function Can(leader) {
  const y = () =>
      h(
        'span.yes',
        null,
        s('svg', { viewBox: '0 0 16 16', role: 'img', 'aria-label': 'yes' }, s('path', { d: 'M3.5 8.300 6.700 11.500 12.700 4.900' })),
      ),
    n = () => h('span.nope', null, s('svg', { viewBox: '0 0 16 16', role: 'img', 'aria-label': 'no' }, s('path', { d: 'M4.500 8h7' }))),
    rows = [
      ['Take money out', y, n, n],
      ['Trade in your name', y, n, n],
      ['Raise the fee', y, n, n],
      ['See your trades', y, n, y],
    ];
  return h(
    'div.can',
    null,
    h('span.what'),
    ['You', leader, 'INTAFACED'].map((x) => h('span.top-of', null, h('span', { title: x }, x))),
    rows.flatMap(([t, ...c]) => [h('span.rule'), h('span.what', null, t), ...c.map((f) => h('span', null, f()))]),
  );
}
