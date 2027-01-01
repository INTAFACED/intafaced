/**
 * Everything the contract can do that isn't an order for the market: alerts, lists, messages, money, the account, agents, help.
 * `practice/account/test/contract.ts` names every single one with the words that lead to it, and the test tries them all.
 *
 * What a person must see before it counts (what it takes away, a money move, a proof) comes as one sheet of questions, so every product
 * that draws `Ask` has all of it. A new key, a password and recovery codes are shown and typed in their own room only.
 */
import { PUBLIC_ACCOUNT } from '../first-words.ts';
import type { Live, MarketId, Plug } from '../../plug.ts';
import type { Alert } from '../../plug/markets.ts';
import type { MoneyDraft, MoneyReviewed, Move } from '../../plug/money.ts';
import { PUSH_NEEDS_CODE } from '../../plug/person.ts';
import type { Answer, Ask as Proving, PersonOrder, Proof } from '../../plug/person.ts';
import type { Rest, RestOrder } from '../../plug/rest.ts';
import type { Room } from '../house.ts';
import { goesSays } from '../alerts.ts';
import { firstLook, pageNow } from '../first-look.ts';
import { price } from '../format.ts';
import { moment } from '../reviews.ts';
import { lockWay } from '../sign-in-lock.ts';
import { askTrades, forgetIt, lineOf, takeBack } from './copied.ts';
import { USING } from './lines.ts';
import { type Shelf, label } from './markets.ts';
import { type Names, namedOnce } from './match.ts';
import type { Act, Ask, Do, Field, Row, Seen } from './rows.ts';
import { val } from './rows.ts';
import { amountOf, cap, cash } from './words.ts';

export interface Deed {
  row: Row;
  names: Names;
  /** Shown before a letter is typed. */ first?: true;
  /**
   * What takes a permission, the account or work away says here what a person has to speak of before it is offered: one of these, every word of it. A word
   * that it only shares with something else, such as "trade", never puts it under Enter.
   */
  about?: readonly string[];
}
type More = Partial<Row> & Pick<Deed, 'first' | 'about'> & { /** What else it is called, as its button. */ called?: readonly string[] };
type Told = Extract<Do, { to: 'told' }>;
const told = (words: string, good = true): Told => ({ to: 'told', words, good });
const work = (run: () => Promise<Do>, words?: string): Do => ({ to: 'work', run, ...(words ? { words } : {}) });
const list = <T>(l: Live<readonly T[]> | undefined): readonly T[] => (l && val(l.read())) ?? [];

// ---------------------------------------------------------------- going somewhere, and asking

export function room(s: Seen, to: Room, part?: string, market?: MarketId): Do {
  const { visit } = s.host,
    place = s.places().find((p) => p.id === to);
  if (visit) return { to: 'go', run: () => visit({ room: to, ...(part ? { part } : {}), ...(market ? { market } : {}) }) };
  return place ? { to: 'go', run: () => place.go() } : told('That room isn’t open here.', false);
}
/** "Are you sure", only where something is lost: it says what. */
export const sure = (title: string, note: string, then: Do, go = title): Do => ({
  to: 'ask',
  ask: { title, note, fields: [], go, grave: true, done: () => then },
});
const field = (id: string, label: string, first = '', hint?: string): Field => ({ id, label, first, ...(hint ? { hint } : {}) });
function ask(
  title: string,
  fields: readonly Field[],
  then: (v: Record<string, string>) => Do | { field: string; words: string },
  more: Partial<Ask> = {},
): Do {
  return {
    to: 'ask',
    ask: {
      title,
      fields,
      done: (v) => {
        for (const f of fields) if (!f.free && !v[f.id]?.trim()) return { field: f.id, words: 'This is still empty.' };
        return then(Object.fromEntries(fields.map((f) => [f.id, v[f.id]!.trim()])));
      },
      ...more,
    },
  };
}
const number = (raw: string, at: string): { n: string } | { field: string; words: string } => {
  const n = amountOf(raw);
  return n ? { n } : { field: at, words: 'That isn’t a number.' };
};

// ---------------------------------------------------------------- orders of the account and of the smaller rooms

const PROOFS: Readonly<Record<Proof, string>> = {
  passkey: 'your passkey',
  wallet: 'your wallet',
  authenticator: 'your authenticator',
  'new authenticator': 'the new authenticator',
  'new password': 'another new password',
  'recovery code': 'your recovery codes',
  password: 'your password',
  'mailed code': 'the mail',
  'texted code': 'the text message',
};
/** Never a password: that is typed in its room. */
function prove(s: Seen, a: Proving): Do {
  const good = a.good.filter((g) => g !== 'password' && g !== 'new password' && g !== 'new authenticator'),
    how = good.find((g) => g !== 'passkey' && g !== 'wallet') ?? good[0],
    p = s.plug.person!;
  if (!how) return sure('This needs your password', a.words, room(s, 'account', 'security'), 'Go to security');
  const code = how !== 'passkey' && how !== 'wallet';
  return {
    to: 'ask',
    ask: {
      title: 'First show that it’s you',
      note: `${a.words}${a.sentTo ? ` We sent a code to ${a.sentTo}.` : ''}`,
      go: 'Confirm',
      grave: true,
      fields: code ? [field('code', `The code from ${PROOFS[how]}`, '', a.tip)] : [],
      done: (v) =>
        code && !v['code']?.trim()
          ? { field: 'code', words: 'Type the code.' }
          : work(async () => after(s, await p.prove(a, { with: how, ...(code ? { code: v['code']!.trim() } : {}) }), 'code')),
    },
  };
}
function after(s: Seen, a: Answer, at?: string): Do {
  switch (a.result) {
    case 'done': {
      const once = a.once?.[0];
      return once
        ? {
            to: 'ask',
            ask: {
              title: once.name,
              note: 'It is shown once. Copy it now and keep it somewhere safe.',
              fields: [],
              go: 'Copy it',
              done: () =>
                work(async () => {
                  const ok = await once.copy();
                  if (ok) once.forget();
                  return told(ok ? 'Copied. It isn’t shown again.' : 'Your browser didn’t allow copying.', ok);
                }),
            },
          }
        : told(a.words);
    }
    case 'asks':
      return prove(s, a.ask);
    case 'refused':
      if (a.code === PUSH_NEEDS_CODE && s.plug.person) {
        const p = s.plug.person;
        return {
          to: 'ask',
          ask: {
            title: 'Confirm alerts on this device',
            note: a.words,
            go: 'Confirm',
            fields: [field('code', '6-digit code', '')],
            done: (v) => {
              const code = v['code']?.trim() ?? '';
              return !/^\d{6}$/.test(code)
                ? { field: 'code', words: 'Type the 6-digit code.' }
                : work(async () => after(s, await p.do({ do: 'tell me by', way: 'push', to: code }), 'code'));
            },
          },
        };
      }
      return { ...told(a.words, false), ...(at ? { field: at } : a.field ? { field: a.field } : {}) };
    case 'unanswered':
      return told(a.words, false);
  }
}
/** The form of the product itself, where it has one: there every change to the account is seen, proved and sent, from wherever somebody comes. */
function formOf({ host }: Seen, what: PersonOrder['do'], id?: string): Do | null {
  const { person: open } = host;
  return open ? { to: 'go', run: () => open({ do: what, ...(id ? { id } : {}) }) } : null;
}
/** An order as its form is asked for: what it is about goes along, so that the form sends this very order. A switch has no form: null. */
export function formFor(o: PersonOrder): { do: PersonOrder['do']; id?: string } | null {
  if (o.do === 'be findable' || o.do === 'tell me about' || o.do === 'tell me by') return null;
  const id = 'id' in o ? o.id : o.do === 'looked over' ? o.what : o.do === 'freeze' ? o.why : undefined;
  return { do: o.do, ...(id ? { id } : {}) };
}
/** What it takes away is shown first. Without that it is done at once. */
function person(s: Seen, o: PersonOrder, title: string, grave = false): Do {
  const p = s.plug.person!,
    to = formFor(o),
    form = to && formOf(s, to.do, to.id);
  if (form) return form;
  return {
    to: 'late',
    make: () => {
      const b = p.before(o),
        go = work(async () => after(s, await p.do(o)));
      return b.refused ? told(b.refused, false) : b.takes.length || grave ? sure(title, b.takes.join(' '), go) : go;
    },
  };
}
/** What it does is read first: the sentence, and under it what goes with it. A `go` makes it a thing plain Enter confirms, once it was there to be read. */
export function rest(s: Seen, o: RestOrder, title: string, go?: string, grave = false): Do {
  const { before, do: run } = s.plug.rest ?? {};
  // `others` offers none of these where they can't be done.
  if (!before || !run) return told('That can’t be done here.', false);
  return {
    to: 'late',
    make: () => {
      const b = before(o),
        then = work(async () => after(s, await run(o)));
      if (b.refused) return told(b.refused, false);
      if (go) return { to: 'ask', ask: { title, note: b.takes.join('\n'), fields: [], go, done: () => then } };
      return b.takes.length || grave ? sure(title, b.takes.join(' '), then) : then;
    },
  };
}

// ---------------------------------------------------------------- money: seen once, confirmed once, sent once

export function sendMoney(s: Seen, d: MoneyDraft): Do {
  const m = s.plug.money!;
  if (s.host.money) {
    const { money } = s.host;
    return { to: 'go', run: () => money(d) };
  }
  return work(async () => {
    const r = await m.review(d);
    return 'refused' in r ? told(r.words, false) : confirmMoney(s, r);
  });
}
function confirmMoney(s: Seen, r: MoneyReviewed): Do {
  const m = s.plug.money!,
    four = r.must.find((x) => x.must === 'last four'),
    yes = r.must.filter((x) => x.must === 'accept');
  return {
    to: 'ask',
    ask: {
      title: 'Review',
      note: [r.words, ...(r.changed ?? []), ...r.steps].join('\n'),
      go: 'Confirm',
      grave: true,
      until: r.until,
      fields: [
        ...(four ? [field('four', four.words, '', 'the last 4')] : []),
        ...yes.map((x) => field(x.must === 'accept' ? x.id : '', x.words, '', 'yes')),
      ],
      done: (v) => {
        if (four && (v['four'] ?? '').trim().length !== 4) return { field: 'four', words: 'Type the last four characters of the address.' };
        for (const x of yes)
          if (x.must === 'accept' && !/^y(es)?$/i.test((v[x.id] ?? '').trim()))
            return { field: x.id, words: 'Type yes if you accept this.' };
        return work(async () => {
          const o = await m
            .send(r, { ...(four ? { lastFour: v['four']!.trim() } : {}), accept: yes.flatMap((x) => (x.must === 'accept' ? [x.id] : [])) })
            .catch(() => null);
          if (!o) return { ...told('No answer yet. It may have gone out, so don’t send it again.', false), over: true };
          if (o.result !== 'accepted') return { ...told(o.words, false), ...(o.result === 'unanswered' ? { over: true } : {}) };
          const move = val(m.moves.read())?.find((x) => x.id === o.move);
          return move?.needs ? reply(s, move) : told(move?.now.words ?? 'It is on its way.');
        });
      },
    },
  };
}
function reply(s: Seen, x: Move): Do {
  const m = s.plug.money!,
    n = x.needs,
    say = (r: Parameters<typeof m.reply>[1], at?: string): Do =>
      work(async () => {
        const a = await m.reply(x.id, r);
        return 'refused' in a
          ? { ...told(a.words, false), ...(at ? { field: at } : {}) }
          : told(val(m.moves.read())?.find((y) => y.id === x.id)?.now.words ?? 'It goes on.');
      });
  if (n?.what === 'code')
    return {
      to: 'ask',
      ask: {
        title: 'One more step',
        note: n.words,
        fields: [field('code', 'Code')],
        go: 'Go on',
        done: (v) => (v['code']?.trim() ? say({ code: v['code'].trim() }, 'code') : { field: 'code', words: 'Type the code.' }),
      },
    };
  if (n?.what === 'signature') return sure('Sign it', n.words, say({ signature: 'yes' }), 'Sign');
  return say('go on');
}

// ---------------------------------------------------------------- the list

/** Everything that can be done now, as rows. Cheap: called on every key press. */
export function deeds(s: Seen, names: Shelf): Deed[] {
  const { plug } = s,
    out: Deed[] = [],
    visitor = val(plug.who.read())?.as === 'visitor';
  /** A row of its own, with what Enter does first. */
  const row = (id: string, title: string, also: string, note: string, acts: readonly Act[], more: More = {}): void => {
    const { first, about, called, ...x } = more;
    out.push({
      row: { id, title, note, word: s.mine.wordFor(id), thing: { is: 'step' }, off: null, means: `${id}|${note}`, acts, ...x },
      names: namedOnce(title, also, called),
      ...(first ? { first } : {}),
      ...(about ? { about } : {}),
    });
  };
  const one = (id: string, title: string, also: string, d: Do, note = '', more: More = {}): void =>
    row(`do:${id}`, title, also, note, [{ id: 'do', title: d.to === 'ask' || d.to === 'late' ? 'Go on' : 'Do it', do: d }], more);
  const act = (id: string, title: string, d: Do, more: Partial<Act> = {}): Act => ({ id, title, do: d, ...more });

  waiting();
  markets();
  money();
  if (!visitor) me();
  settings();
  others();
  promise();
  door();
  if (plug.look)
    for (const e of (plug.examples ?? []).slice(0, 8))
      row(`public:${e.address.slice(0, 10)}`, `See ${e.name}`, 'public account address whale watch look follow', 'read only', [
        act('look', 'See this account', { to: 'look', address: e.address }),
      ]);
  if (plug.copy && !visitor) {
    const copy = plug.copy,
      now = val(copy.now.read()),
      who = val(plug.who.read()),
      visit = s.host.visit;
    const mayLook = visit && plug.mode === 'practice' && who?.as === 'person' && !who.next?.wallet;
    if (mayLook && copy.borrow) {
      const { borrow } = copy;
      one(
        'borrow a public account',
        PUBLIC_ACCOUNT,
        'borrow a public account look at see someone else’s somebody elses other people trades positions trader whale lend lent look only',
        work(async () => {
          const end = await borrow(pageNow());
          if ('words' in end) return told(end.words, false);
          // The page first, and then the account on it: nobody sees the starting screen or an empty Home.
          return {
            to: 'go',
            run() {
              visit({ room: 'home' });
              end.show();
            },
          };
        }, 'Reading a public account. This takes a few seconds.'),
        'View only. Your own account doesn’t change',
      );
    }
    if (mayLook)
      one(
        'first look',
        'First look',
        'welcome onboarding starting screen',
        {
          to: 'go',
          run: () => firstLook(copy, () => visit({ room: 'home' })),
        },
        'Open the starting screen on Home',
      );
    one(
      'use my trades',
      'Use my trades',
      'copy play bring in hyperliquid account address practice import paste money',
      // Without a window the line itself asks: the address goes behind these words.
      s.host.owns ? { to: 'line', text: USING } : askTrades(plug.copy),
      s.host.owns ? 'a copy, from the account’s public address' : '',
    );
    // Whoever signs in with a wallet of their own has told us an address already.
    for (const { id, kind, words } of (plug.person && val(plug.person.security.read())?.ways) ?? [])
      if (kind === 'wallet') {
        const { asks, go, means } = lineOf(plug.copy, now, id.slice('wallet:'.length), s.host.owns);
        one(
          `use my trades of ${id}`,
          asks ? `Copy ${words} in place of your account` : `Use the trades of ${words}`,
          'use the trades of my copy play hyperliquid account wallet practice import money',
          go,
          asks ?? 'the wallet you sign in with',
          { means },
        );
      }
    const asked = s.host.owns && now?.at === 'copied' && now.asks && !now.refused ? now : undefined;
    if (now && now.at !== 'none' && now.made)
      one(
        'clear the copy',
        asked ? 'Clear the copy, and what you did on it' : 'Clear the copied account',
        // Not "trades" or "hyperliquid": who types those looks for something, and nothing that takes away stands first for them.
        'undo copy copied account back',
        takeBack(plug.copy, s.host.owns ? 'line' : 'window', asked),
        asked?.asks ?? '',
        { means: `clear|${now.made.copied}|${asked?.revision ?? ''}|${asked?.asks ?? ''}`, about: ['clear', 'copy', 'copied', 'undo'] },
      );
    if (now && now.at !== 'none' && now.made?.address)
      one(
        'forget the address',
        'Forget the address I copied',
        'delete remove hyperliquid account private privacy',
        forgetIt(plug.copy),
        'your copy stays',
      );
  }
  if (plug.runs)
    one(
      'again',
      'Get more dollars, or begin again',
      'add top up refill money start over reset restart broke lost everything fresh account from before bring back',
      room(s, 'account', 'dollars'),
      'from us, to trade with. It isn’t real money',
      { about: ['start over', 'reset', 'begin again', 'more dollars'] },
    );
  return out;

  function waiting(): void {
    const { waits } = plug;
    if (!waits) return;
    one(
      'wait',
      'Let an order wait',
      'if when once candle close condition conditional order trigger automatic later waiting',
      { to: 'line', text: 'if ' },
      'if btc closes the hour below …',
    );
    const gone = (id: string, words: string): Do =>
      work(async () => {
        const r = await waits.drop(id);
        return 'refused' in r ? told(r.words, false) : told(words);
      });
    for (const w of val(waits.read()) ?? []) {
      if (w.state === 'over') continue;
      const m = names.by.get(w.market),
        base = m ? label(m, names.by) : w.market,
        also = `waiting orders wait if when my open cancel stop change ${m?.name ?? ''} ${base}`,
        open = act('open', `Open ${base}`, { to: 'go', run: () => s.host.open(w.market) });
      if (w.state === 'ready' && w.draft)
        row(
          `ready:${w.id}`,
          `${w.happened!.words}`,
          also,
          cap(w.act),
          [act('review', 'Review', { to: 'review', draft: w.draft }), act('drop', 'Let it pass', gone(w.id, 'Let go.')), open],
          { first: true },
        );
      else
        row(`hold:${w.id}`, `When ${w.words}, ${w.act}`, also, w.mode === 'send' ? 'sends itself' : 'asks you', [
          ...(w.when.is === 'watch'
            ? []
            : [
                act(
                  'change',
                  'Change its price…',
                  ask(`Move what ${base} waits for`, [field('price', 'Price', w.when.price)], (v) => {
                    const n = number(v['price']!, 'price');
                    return 'n' in n
                      ? work(async () => {
                          const r = await waits.change(w.id, { price: n.n });
                          return 'refused' in r ? { ...told(r.words, false), field: 'price' } : told('Changed.');
                        })
                      : n;
                  }),
                ),
              ]),
          act('drop', 'Take it away', gone(w.id, 'It doesn’t wait any more.')),
          open,
          ...(w.mode === 'send'
            ? [
                act(
                  'mode',
                  'Ask me first',
                  work(async () => {
                    const r = await waits.change(w.id, { mode: 'ask' });
                    return 'refused' in r ? told(r.words, false) : told('It asks you first.');
                  }),
                ),
              ]
            : []),
        ]);
    }
  }
  function markets(): void {
    const d = plug.daily;
    if (!d) return;
    const done = (r: Promise<{ done: true } | { refused: string; words: string }>, words: string, undo?: Told['undo']): Promise<Do> =>
      r.then((x) => ('refused' in x ? told(x.words, false) : { ...told(words), ...(undo ? { undo } : {}) }));
    const state: Readonly<Record<Alert['state'], string>> = {
      watching: '',
      blind: 'can’t ring now',
      rang: 'rang',
      paused: 'paused',
      stopped: 'stopped',
      ended: 'over',
      saving: 'being saved',
      leaving: 'being taken away',
      unsure: 'nobody knows yet whether it was saved',
    };
    one('alert', 'Set a price alert', 'alarm notify tell me when price', { to: 'line', text: 'alert ' });
    for (const a of val(d.alerts.read())?.list ?? []) {
      const m = names.by.get(a.market),
        at = a.on ? goesSays(a.on) : m ? price(a.price, m.priceStep(a.price)) : a.price,
        base = m ? label(m, names.by) : a.market,
        paused = a.state === 'paused' || a.state === 'stopped';
      const change = async (p: string): Promise<Do> => {
        const r = await d.alerts.change(a.id, { price: p });
        return 'refused' in r
          ? { ...told(r.words, false), field: 'price' }
          : told(`The ${base} alert is at ${m ? price(r.price, m.priceStep(r.price)) : r.price}.`);
      };
      const pause = (on: boolean): Do =>
        work(() =>
          done(d.alerts.pause(a.id, on), on ? 'Paused.' : 'It rings again.', {
            words: on ? 'the pause' : 'going on',
            do: { to: 'late', make: () => pause(!on) },
          }),
        );
      row(
        `alert:${a.id}`,
        a.on ? `${base} alert: ${at}` : `${base} alert at ${at}`,
        `price my ${m?.name ?? ''} ${a.note ?? ''} alerts pause delete remove change`,
        [a.on ? null : a.way === 'up' ? 'when it rises' : 'when it falls', state[a.state], a.note].filter(Boolean).join(' · '),
        [
          ...(a.on
            ? []
            : [
                act(
                  'change',
                  'Change its price…',
                  ask(`Move the ${base} alert`, [field('price', 'Price', a.price)], (v) => {
                    const n = number(v['price']!, 'price');
                    return 'n' in n ? work(() => change(n.n)) : n;
                  }),
                ),
              ]),
          ...(paused || a.state === 'watching' || a.state === 'blind'
            ? [act('pause', paused ? 'Go on ringing' : 'Pause it', pause(!paused))]
            : []),
          act('open', `Open ${base}`, { to: 'go', run: () => s.host.open(a.market) }),
          act(
            'remove',
            'Remove it',
            work(() =>
              done(d.alerts.remove(a.id), 'The alert is gone.', {
                words: `removing the ${base} alert`,
                do: work(async () => {
                  const r = await d.alerts.make({
                    market: a.market,
                    price: a.price,
                    ...(a.on ? { on: a.on } : {}),
                    note: a.note,
                    again: a.again,
                    until: a.until,
                  });
                  return 'refused' in r ? told(r.words, false) : told('The alert is back.');
                }),
              }),
            ),
            { danger: true },
          ),
        ],
      );
    }
    for (const w of val(d.alerts.ways.read()) ?? [])
      if (w.id !== 'here') {
        const on = w.state === 'on',
          by = w.id === 'push' ? 'on your device' : 'by mail';
        one(
          `way:${w.id}`,
          `Price alerts ${by}`,
          'notifications email phone push bell',
          work(() => done(d.alerts.turn(w.id, !on), `Alerts ${by} are ${on ? 'off' : 'on'}.`)),
          w.state === 'on' ? 'on' : w.state === 'off' ? 'off' : w.words,
        );
      }
    const lists = val(d.lists.read()) ?? [],
      here = s.here ? names.by.get(s.here) : undefined;
    one(
      'list',
      'Make a new list',
      'watchlist markets create',
      ask(
        'A new list',
        [field('name', 'Name', '', 'Metals')],
        (v) =>
          work(async () => {
            const r = await d.lists.make(v['name']!, here ? [here.id] : []);
            return 'refused' in r
              ? { ...told(r.words, false), field: 'name' }
              : told(`“${r.name}” is there${here ? `, with ${here.base} in it` : ''}.`);
          }),
        here ? { note: `${here.base} goes in it.` } : {},
      ),
    );
    lists.forEach((l, i) => {
      const inIt = !!here && l.markets.includes(here.id);
      row(`list:${l.id}`, l.name, 'list watchlist markets my', `${l.markets.length} ${l.markets.length === 1 ? 'market' : 'markets'}`, [
        act('open', 'Open it', room(s, 'markets', l.id)),
        ...(here
          ? [
              act(
                'put',
                inIt ? `Take ${here.base} out` : `Put ${here.base} in`,
                work(() =>
                  done(
                    d.lists.change(l.id, inIt ? { remove: [here.id] } : { add: [here.id] }),
                    inIt ? `${here.base} is out of “${l.name}”.` : `${here.base} is in “${l.name}”.`,
                  ),
                ),
              ),
            ]
          : []),
        act(
          'name',
          'Rename it…',
          ask('Rename the list', [field('name', 'Name', l.name)], (v) =>
            work(() => done(d.lists.change(l.id, { name: v['name']! }), 'Renamed.')),
          ),
        ),
        ...(i
          ? [
              act(
                'drop',
                'Delete the list',
                sure(
                  `Delete “${l.name}”`,
                  `Its ${l.markets.length} markets stay where they are. Only the list goes.`,
                  work(() =>
                    done(d.lists.drop(l.id), 'The list is gone.', {
                      words: `deleting “${l.name}”`,
                      do: work(async () => {
                        const r = await d.lists.make(l.name, l.markets);
                        return 'refused' in r ? told(r.words, false) : told('The list is back.');
                      }),
                    }),
                  ),
                ),
                { danger: true },
              ),
            ]
          : []),
      ]);
    });
    const unread = val(d.inbox.read())?.unread ?? 0;
    if (unread)
      one(
        'read',
        'Mark all messages as read',
        'inbox unread notifications',
        work(() => done(d.inbox.mark('all'), 'All read.')),
        `${unread} unread`,
      );
    one('swap', 'Convert one coin into another', 'swap exchange buy sell change', { to: 'line', text: 'convert ' });
  }

  function money(): void {
    const m = plug.money;
    if (!m) return;
    one('move', 'Move money between my places', 'transfer wallet trading spending deposit withdraw', { to: 'line', text: 'move ' });
    one('send', 'Send money to somebody', 'pay transfer withdraw out address', { to: 'line', text: 'send ' });
    for (const w of val(m.ways.read()) ?? [])
      if (w.from === 'outside' && w.address)
        row(
          `way:${w.id}`,
          `Add ${w.asset}${w.network ? ` on ${w.network}` : ''}`,
          'deposit fund receive my address top up money in',
          w.dangers[0] ?? '',
          [
            act('copy', 'Copy the address to send to', { to: 'copy', text: w.address }),
            act('open', 'Show it large', room(s, 'money', 'add')),
          ],
          w.off ? { off: w.off.words } : {},
        );
    for (const x of val(m.moves.read())
      ?.filter((x) => !x.endedAt || x.needs)
      .slice(0, 12) ?? [])
      row(
        `move:${x.id}`,
        `${cash(x.amount, false, 8)} ${x.asset}: ${x.now.words}`,
        `money transfer on its way ${x.kind} where`,
        x.needs?.words ?? x.problem ?? '',
        [
          ...(x.needs
            ? [act('go', x.needs.what === 'signature' ? 'Sign it' : x.needs.what === 'code' ? 'Type the code…' : 'Go on', reply(s, x))]
            : []),
          ...(x.raise && !x.endedAt
            ? [
                act(
                  'raise',
                  `Raise the fee to at most ${x.raise.most} ${x.raise.asset}`,
                  work(async () => {
                    const a = await m.reply(x.id, { raise: x.raise!.most });
                    return 'refused' in a ? told(a.words, false) : told('The network is offered more for it. It stays one payment.');
                  }),
                ),
              ]
            : []),
          act('open', 'Show where it is', room(s, 'money', x.id)),
          ...(x.needs?.what === 'signature'
            ? [
                act(
                  'no',
                  'Don’t sign it',
                  work(async () => {
                    const a = await m.reply(x.id, { signature: 'no' });
                    return 'refused' in a ? told(a.words, false) : told('Not signed. Nothing left.');
                  }),
                  { danger: true },
                ),
              ]
            : []),
          ...(x.canStop
            ? [
                act(
                  'stop',
                  'Call it back',
                  sure(
                    'Call it back',
                    'Nothing has left yet, so nothing is lost.',
                    work(async () => {
                      const a = await m.reply(x.id, 'stop');
                      return 'refused' in a ? told(a.words, false) : told('Called back. The money stayed where it was.');
                    }),
                  ),
                  { danger: true },
                ),
              ]
            : []),
        ],
        x.needs ? { first: true } : {},
      );
    for (const x of (val(m.statements.read()) ?? []).slice(0, 24))
      row(`statement:${x.id}`, `Statement of ${x.name}`, 'download file tax month report csv', x.running ? 'so far' : '', [
        act('file', 'Save it as a file', file({ statement: x.id })),
        act('open', 'Open it', room(s, 'activity', x.id)),
      ]);
    for (const x of (val(m.years?.read()) ?? []).slice(0, 8))
      row(
        `year:${x.id}`,
        `${x.id} tax report`,
        'download taxes report for csv year every trade export tax file of',
        x.running ? 'so far' : '',
        [act('file', 'Download tax report', file({ year: x.id }))],
      );
    one(
      'file',
      'Save my activity as a file',
      'download export csv tax report history trades activity',
      file({ activity: { what: 'all' } }),
    );
    function file(of: Parameters<NonNullable<Plug['money']>['file']>[0]): Do {
      return work(async () => {
        const f = await m!.file(of);
        if ('refused' in f) return told(f.words, false);
        return { to: 'save', name: f.name, type: f.type, text: f.text };
      });
    }
  }

  function me(): void {
    const p = plug.person;
    if (!p) return;
    // What this place can't do has no row. What it does only in its own room (a proof, a password) leads there.
    const can = (what: PersonOrder['do']): boolean => p.can?.(what) ?? true;
    const o = (
      id: string,
      title: string,
      also: string,
      order: PersonOrder,
      note = '',
      grave = false,
      more: Pick<More, 'first' | 'about' | 'called'> = {},
    ): void => {
      if (can(order.do)) one(id, title, also, person(s, order, title, grave), note, more);
    };
    const type = (
      what: PersonOrder['do'],
      id: string,
      title: string,
      also: string,
      fields: readonly Field[],
      order: (v: Record<string, string>) => PersonOrder | { field: string; words: string },
      note?: string,
    ): void => {
      if (!can(what)) return;
      one(
        id,
        title,
        also,
        formOf(s, what) ??
          ask(
            title,
            fields,
            (v) => {
              const x = order(v);
              return 'do' in x ? person(s, x, title) : x;
            },
            note ? { note } : {},
          ),
      );
    };
    const by = (what: PersonOrder['do'], id: string, title: string, also: string, part = 'security'): void => {
      if (can(what)) one(id, title, also, formOf(s, what) ?? room(s, 'account', part));
    };
    const who = val(p.me.read()),
      safe = val(p.security.read()),
      st = val(p.standing.read()),
      dev = val(p.devices.read()),
      keys = p.keys && val(p.keys.read()),
      tell = p.telling && val(p.telling.read());
    // The first minutes
    const { picking } = p;
    if (picking)
      one(
        'wallet',
        'My wallet',
        'make create first connect choose another metamask rabby ledger back up seed key safe address lost phone recover export',
        {
          to: 'go',
          run: () => picking.set(true),
        },
      );
    if (p.wallets && val(p.wallets.read())?.made?.back)
      o('stop new passkey', 'Stop the new passkey for my wallet', 'cancel recovery stolen hacked security not me', {
        do: 'get back into the wallet',
        step: 'stop',
      });
    if (who?.invitedBy?.until) o('invite', 'Say who invited me', 'invite referral friend', { do: 'accept the invite' });
    // Who I am
    if (who) {
      type('change name', 'name', 'Change my name', 'profile', [field('name', 'Name', who.name ?? '')], (v) => ({
        do: 'change name',
        name: v['name']!,
      }));
      type(
        'change handle',
        'handle',
        'Change my handle',
        'username profile',
        [field('handle', 'Handle', who.handle)],
        (v) => ({ do: 'change handle', handle: v['handle']! }),
        who.handleChanges === null ? undefined : `You can still change it ${who.handleChanges} times.`,
      );
      o(
        'findable',
        'Let others find me by my handle',
        'private search visible',
        { do: 'be findable', on: !who.findable },
        who.findable ? 'on' : 'off',
      );
      if (who.email && !who.email.proved) o('prove', 'Confirm my email', 'verify mail', { do: 'prove email' });
      type('change email', 'email', 'Change my email', 'mail address', [field('to', 'New email')], (v) => ({
        do: 'change email',
        to: v['to']!,
      }));
      type(
        'change phone',
        'phone',
        'Change my phone number',
        'mobile text sms',
        [{ ...field('to', 'New number'), hint: 'empty removes it', free: true }],
        (v) => ({ do: 'change phone', to: v['to'] || null }),
      );
      one('id', 'Copy my account number', 'id support', { to: 'copy', text: who.id });
    }
    // Getting in, and proving it
    by('change password', 'password', 'Change my password', 'sign in security', 'password');
    by('add passkey', 'passkey', 'Add a passkey', 'sign in fingerprint face security', 'passkey');
    by(
      safe?.ways.some((w) => w.kind === 'authenticator') ? 'replace authenticator' : 'add authenticator',
      'authenticator',
      safe?.ways.some((w) => w.kind === 'authenticator') ? 'Replace my authenticator' : 'Add an authenticator',
      '2fa second step security app code',
      'authenticator',
    );
    by('new recovery codes', 'recovery', 'Create new recovery codes', 'backup codes 2fa security');
    o('link', 'Sign in with my wallet too', 'link connect wallet security', { do: 'link wallet' });
    for (const w of safe?.ways ?? [])
      row(`way in:${w.id}`, w.words, `way to sign in ${w.kind} security`, w.kind, [
        ...(w.kind === 'passkey' && can('rename passkey')
          ? [
              act(
                'name',
                'Rename it…',
                formOf(s, 'rename passkey', w.id) ??
                  ask('Rename the passkey', [field('label', 'Name', w.words)], (v) =>
                    person(s, { do: 'rename passkey', id: w.id, label: v['label']! }, 'Rename'),
                  ),
              ),
            ]
          : []),
        act('open', 'Open security', room(s, 'account', 'security')),
        ...(can('remove way in') && (w.kind === 'passkey' || w.kind === 'authenticator')
          ? [act('remove', 'Remove it', person(s, { do: 'remove way in', id: w.id }, `Remove ${w.words}`, true), { danger: true })]
          : []),
      ]);
    type(
      'set mail word',
      'mail word',
      'Set the word in our real mails',
      'phishing security',
      [field('word', 'Word', safe?.mailWord ?? '')],
      (v) => ({ do: 'set mail word', word: v['word']! }),
      'It stands in every real mail of ours. A mail without it is false.',
    );
    type(
      'set idle sign-out',
      'idle',
      'Sign me out after a while',
      'idle timeout minutes auto lock security',
      [field('minutes', 'Minutes without use', safe?.idle.seconds ? String(Math.round(safe.idle.seconds / 60)) : '')],
      (v) => {
        const n = Number(v['minutes']);
        return n > 0
          ? { do: 'set idle sign-out', seconds: Math.round(n * 60) }
          : { field: 'minutes', words: 'That isn’t a number of minutes.' };
      },
    );
    const proof = safe ? safe.ways.some((w) => w.for.includes('second step')) : null;
    if (lockWay(safe?.lock, proof, st ? st.is === 'frozen' : null) === 'unlock')
      o('unlock', 'Unlock sign-in changes', 'allow security lock passkey authenticator password', { do: 'ask to unlock' });
    else if (safe?.lock.is === 'open') o('lock', 'Lock every change to sign-in', 'security freeze protect', { do: 'lock changes' });
    if (safe?.reset)
      o('stop reset', 'Stop the reset of my second step', 'security not me', { do: 'stop the reset' }, 'if it wasn’t you', false, {
        first: true,
      });
    // Devices
    o('out', 'Sign out', 'log out logout off leave', { do: 'sign out' }, '', true);
    if (dev && dev.list.filter((x) => x.signedIn).length > 1)
      o('others', 'Sign out my other devices', 'log out everywhere security', { do: 'sign out the others' }, '', true);
    for (const x of dev?.list ?? [])
      if (!x.here && (x.signedIn || x.unseen))
        row(
          `device:${x.id}`,
          x.name,
          'device session computer phone security',
          x.unseen ? 'new: was that you?' : x.signedIn ? 'signed in' : 'trusted',
          [
            ...(x.unseen ? [act('me', 'That was me', person(s, { do: 'that was me', id: x.id }, 'That was me'))] : []),
            ...(x.signedIn ? [act('out', 'Sign it out', person(s, { do: 'sign out device', id: x.id }, `Sign out ${x.name}`))] : []),
            // Only a device the service remembers can be forgotten: a sign-in by itself is ended.
            ...(!x.signedIn || !p.can
              ? [
                  act(
                    'forget',
                    'Not mine: sign out and forget it',
                    person(s, { do: 'forget device', id: x.id }, `Forget ${x.name}`, true),
                    {
                      danger: true,
                    },
                  ),
                ]
              : []),
          ],
          x.unseen ? { first: true } : {},
        );
    for (const x of dev?.waiting ?? [])
      row(
        `waiting:${x.id}`,
        `${x.name} wants to come in`,
        'device let in allow door',
        'only if you are holding it',
        [act('in', 'Approve sign-in', person(s, { do: 'let in', id: x.id }, `Let ${x.name} in`, true))],
        { first: true },
      );
    // Emergencies and leaving
    if (st?.is === 'frozen') {
      o('ask unfreeze', 'Ask to open my account again', 'unfreeze', { do: 'ask to unfreeze' }, '', false, { first: true });
      o('unfreeze', 'Open my account again', 'unfreeze', { do: 'unfreeze' });
    } else {
      o('freeze', 'Freeze my account', 'lock stop emergency all now', { do: 'freeze', why: 'my own reasons' }, '', true, {
        about: ['freeze', 'lock', 'emergency', 'stop account'],
        called: ['Freeze everything'],
      });
      o('break', 'Take a break from trading', 'pause freeze stop gambling', { do: 'freeze', why: 'a break' }, '', true, {
        about: ['break', 'pause', 'freeze', 'gambling', 'stop trading'],
      });
    }
    o(
      'broken',
      'Unauthorized account access',
      'hacked stolen emergency help freeze somebody got into my account',
      { do: 'someone got in' },
      'signs out everything',
      true,
    );
    for (const x of st?.brokenInto?.todo ?? [])
      if (!x.done) {
        if (x.what === 'devices' || x.what === 'addresses')
          o(`looked ${x.what}`, `I looked over my ${x.what}`, 'checked security', { do: 'looked over', what: x.what }, x.words);
        else one(`todo ${x.what}`, x.words, 'security checked', room(s, 'account', 'security'));
      }
    if (st?.brokenInto)
      type('tell of stolen money', 'stolen', 'Tell about stolen money', 'hacked police report', [field('words', 'What happened')], (v) => ({
        do: 'tell of stolen money',
        words: v['words']!,
      }));
    if (st?.limits.length && !st.appeal)
      type(
        'appeal',
        'appeal',
        'Say that a limit is wrong',
        'appeal blocked limited',
        [field('words', 'Why')],
        (v) => ({ do: 'appeal', words: v['words']! }),
        st.limits[0]!.words,
      );
    if (st?.closing) o('keep', 'Keep my account after all', 'closing stop delete', { do: 'keep account' }, '', false, { first: true });
    else
      o('close', 'Close my account', 'delete leave remove', { do: 'close account' }, '', true, {
        about: ['close account', 'delete account', 'leave account', 'remove account'],
      });
    // Keys
    by('make key', 'key', 'Make an API key', 'program bot keys', 'keys');
    for (const k of keys?.list ?? [])
      if (!k.over)
        row(`key:${k.id}`, k.name, 'api key program agent', `starts with ${k.starts}`, [
          act('open', 'Open it', room(s, 'account', 'keys')),
          ...(can('replace key') ? [act('replace', 'Replace it…', room(s, 'account', 'keys'))] : []),
          act('end', 'End it now', person(s, { do: 'end key', id: k.id }, `End ${k.name}`, true), { danger: true }),
        ]);
    if (keys?.list.some((k) => !k.over))
      o('end keys', 'End all API keys', 'program bot bots stop emergency', { do: 'end all keys' }, '', true, {
        about: ['api', 'key', 'program', 'bot', 'emergency'],
      });
    if (p.traders)
      one('acting', 'Who may act for you', 'allowed permission trade for me agent session api key keys app', room(s, 'account', 'keys'));
    for (const t of (p.traders && val(p.traders.read())) ?? [])
      if (can('stop trading for me'))
        o(
          `trader:${t.id}`,
          t.id === 'app'
            ? 'Take this device’s permission to trade back'
            : t.id === 'stops'
              ? 'Take back the permission for stop losses and take profits'
              : `Take the permission to trade back from ${t.program ?? (p.devices && val(p.devices.read()))?.list.find((d) => d.id === t.device)?.name ?? 'another device'}`,
          'revoke end remove away agent session stop trading from for me lost phone device',
          { do: 'stop trading for me', id: t.id },
          '',
          true,
          { about: ['permission', 'revoke', 'device', 'phone', 'session', 'agent'] },
        );
    if (p.letters)
      one(
        'letters',
        'Write to Support',
        'support help contact customer service complaint message letter ticket chat person write to us',
        room(s, 'account', 'support'),
      );
    // Being told
    if (p.telling)
      one(
        'telling',
        'Notifications',
        'notifications notify messages mail push telegram text alerts tell me what we tell you',
        room(s, 'account', 'telling'),
      );
    const by2 = { app: 'in the app', email: 'by mail', push: 'on this device', sms: 'by text message', telegram: 'on Telegram' } as const;
    for (const w of tell?.ways ?? [])
      if (w.way === 'push' && w.state !== 'off' && p.can('tell me by')) {
        const here = w.state === 'on' && w.here === true;
        one(
          'reach push',
          here ? 'Turn off alerts on this device' : 'Allow alerts on this device',
          'notifications push alerts tell me device warnings',
          person(s, { do: 'tell me by', way: 'push', to: here ? null : 'this-device' }, 'Alerts on this device'),
          'Position risk, fills and price alerts',
        );
      }
    if (tell?.ways?.some((w) => w.way === 'telegram' && w.state === 'not set up') && p.can('tell me by'))
      one(
        'reach telegram',
        'Connect Telegram',
        'telegram chat bot alerts notifications messages',
        room(s, 'account', 'telling'),
        'Fills, price alerts and a trade in danger',
      );
    for (const a of tell?.about ?? [])
      if (!a.always)
        row(
          `tell:${a.id}`,
          `Tell me about ${a.words}`,
          'notifications messages',
          a.on.length ? a.on.map((way) => by2[way]).join(', ') : 'off',
          a.can.map((way) =>
            act(
              `tell ${way}`,
              `${a.on.includes(way) ? 'Not any more' : 'Also'} ${by2[way]}`,
              person(s, { do: 'tell me about', id: a.id, way, on: !a.on.includes(way) }, a.words),
            ),
          ),
        );
  }

  function settings(): void {
    const p = plug.person,
      now = p?.settings && val(p.settings.read());
    if (!p || !now) return;
    const set = (x: Partial<typeof now>, words: string, was: Partial<typeof now>): Do =>
      work(async () => {
        const a = after(s, await p.do({ do: 'set', settings: x }));
        return a.to === 'told' && a.good
          ? {
              ...told(words),
              stays: true,
              undo: { words: words.replace(/\.$/, '').toLowerCase(), do: { to: 'late', make: () => set(was, 'Back as it was.', x) } },
            }
          : a;
      });
    const flip = (k: 'hideAmounts' | 'clearColours' | 'sounds' | 'keys', title: string, also: string): void => {
      if (now[k] === undefined) return;
      one(
        `set:${k}`,
        title,
        `${also} setting`,
        set({ [k]: !now[k] }, `${title}: ${now[k] ? 'off' : 'on'}.`, { [k]: now[k] }),
        now[k] ? 'on' : 'off',
      );
    };
    // A product that covers amounts itself has a place for it.
    if (!s.places().some((x) => x.id === 'hide')) flip('hideAmounts', 'Hide amounts', 'cover privacy private balances show');
    flip('clearColours', 'Colours everyone can tell apart', 'colour blind red green');
    flip('sounds', 'Sounds', 'sound mute quiet');
    flip('keys', 'Trading keys', 'keyboard shortcuts hotkeys');
    for (const l of now.languages ?? [])
      if (l.code !== now.language)
        one(
          `language:${l.code}`,
          `Language: ${l.name}`,
          `language ${l.code} setting`,
          set({ language: l.code }, `Language: ${l.name}.`, { language: now.language }),
        );
    for (const c of now.currencies ?? [])
      if (c !== now.currency)
        one(
          `currency:${c}`,
          `Totals in ${c}`,
          'currency setting money',
          set({ currency: c }, `Totals in ${c}.`, { currency: now.currency }),
        );
  }

  function others(): void {
    const r = plug.rest;
    if (!r) return;
    const o = (id: string, title: string, also: string, order: RestOrder, note = '', grave = false, more: More = {}): void =>
      one(id, title, also, rest(s, order, title, undefined, grave), note, more);
    // Help can be there before the rest is: what can't be done isn't offered.
    const can: Partial<Rest> = r.before && r.do ? r : {};
    const rules = can.rules && val(can.rules.read()),
      hard = { ...field('hard', 'Hold my orders, or only warn?', 'hold'), hint: 'hold or warn' },
      isHard = (v: Record<string, string>): boolean => !/^w/i.test(v['hard']!);
    if (rules) {
      const rule = (
        id: string,
        title: string,
        also: string,
        now: string,
        label: string,
        first: string,
        order: (n: string, hard: boolean) => RestOrder,
        off: RestOrder,
      ): void =>
        row(`rule:${id}`, title, `rule limit own discipline ${also}`, now, [
          act(
            'set',
            now === 'off' ? 'Set it…' : 'Change it…',
            ask(
              title,
              [field('n', label, first), hard],
              (v) => {
                const n = number(v['n']!, 'n');
                return 'n' in n ? rest(s, order(n.n, isHard(v)), title, 'Set it') : n;
              },
              { note: 'Tighter counts at once. Looser counts a day later.' },
            ),
          ),
          ...(now === 'off' ? [] : [act('off', 'Turn it off', rest(s, off, `Turn off: ${title}`, 'Turn it off'), { danger: true })]),
        ]);
      const { dayLoss: a, pause: b, count: c } = rules;
      rule(
        'day',
        'Stop me after losing too much in a day',
        'daily loss',
        a.now ? `${cash(a.now.most)} USDC` : 'off',
        'The most to lose',
        a.now?.most ?? '',
        (n, h) => ({ do: 'rule', dayLoss: { most: n, hard: h } }),
        { do: 'rule', dayLoss: null },
      );
      rule(
        'pause',
        'Make me pause after a losing trade',
        'cool down tilt revenge',
        b.now ? `${b.now.minutes} min` : 'off',
        'Minutes',
        String(b.now?.minutes ?? ''),
        (n, h) => ({ do: 'rule', pause: { minutes: Math.round(Number(n)), hard: h } }),
        { do: 'rule', pause: null },
      );
      rule(
        'count',
        'Limit how many trades I open in a day',
        'overtrading number',
        c.now?.day ? `${c.now.day} a day` : c.now?.hour ? `${c.now.hour} an hour` : 'off',
        'Trades a day',
        String(c.now?.day ?? ''),
        (n, h) => ({ do: 'rule', count: { hour: c.now?.hour ?? null, day: Math.round(Number(n)), hard: h } }),
        { do: 'rule', count: null },
      );
    }
    if (rules)
      one(
        'done',
        'Done, no new trades',
        'stop trading lock out break cool down no more finish today tilt',
        { to: 'line', text: 'done' },
        rules.done ? `until ${moment(rules.done, s.now())}` : 'done, or done 1h',
      );
    if (!visitor && can.agents) one('agent', 'Make an agent', 'bot grid automatic regular buy assistant ai', room(s, 'agents', 'new'));
    const agents = list(can.agents);
    if (agents.some((a) => a.state === 'runs'))
      o(
        'stop agents',
        'Stop all agents',
        'bot emergency off',
        { do: 'stop agent', agent: 'all', positions: 'keep' },
        'their positions keep their stops',
        true,
        { about: ['agent', 'bot', 'emergency'] },
      );
    for (const a of agents) {
      row(`agent:${a.id}`, a.name, 'agent bot automatic', `${a.state}, ${cash(a.result, true)} USDC`, [
        act('open', 'Open it', room(s, 'agents', a.id)),
        ...(a.state === 'runs'
          ? [
              act('stop', 'Stop it, keep its positions', rest(s, { do: 'stop agent', agent: a.id, positions: 'keep' }, `Stop ${a.name}`)),
              act(
                'stop close',
                'Stop it and close its positions',
                rest(s, { do: 'stop agent', agent: a.id, positions: 'close' }, `Stop ${a.name} and close`, undefined, true),
                { danger: true },
              ),
            ]
          : []),
        ...(a.state === 'stopped'
          ? [act('start', 'Start it again', rest(s, { do: 'start agent', agent: a.id }, `Start ${a.name}`, undefined, true))]
          : []),
        act(
          'limits',
          'Change what it may lose in a day…',
          ask(`What ${a.name} may lose`, [field('n', 'The most it may lose in a day', a.limits.lossADay)], (v) => {
            const n = number(v['n']!, 'n');
            return 'n' in n ? rest(s, { do: 'change limits', agent: a.id, limits: { lossADay: n.n } }, 'Change its limit') : n;
          }),
        ),
        ...(a.state === 'ended'
          ? []
          : [
              act('end', 'End it and bring the money back', rest(s, { do: 'end agent', agent: a.id }, `End ${a.name}`, undefined, true), {
                danger: true,
              }),
            ]),
      ]);
      for (const w of a.wishes)
        row(
          `wish:${a.id}:${w.id}`,
          `${a.name} asks: ${w.words}`,
          'agent wish answer allow',
          w.why,
          [
            act('yes', 'Say yes', rest(s, { do: 'answer agent', agent: a.id, wish: w.id, yes: true }, w.words, undefined, true)),
            act('no', 'Say no', rest(s, { do: 'answer agent', agent: a.id, wish: w.id, yes: false }, w.words)),
          ],
          { first: true },
        );
    }
    if (can.talks)
      one(
        'person',
        'Ask a person',
        'help support contact question problem report bug broken',
        ask('Ask a person', [field('words', 'Your question')], (v) =>
          rest(s, { do: 'ask a person', words: v['words']!, about: { kind: 'something else', id: null } }, 'Ask a person'),
        ),
      );
    for (const t of list(can.talks)) {
      const state = t.state,
        open = state !== 'closed' && state !== 'solved';
      row(
        `talk:${t.id}`,
        t.title,
        'conversation support help question answer',
        state,
        [
          act('open', 'Open it', room(s, 'help', t.id)),
          act(
            'write',
            'Write…',
            ask(t.title, [field('words', 'Your words')], (v) => rest(s, { do: 'write', talk: t.id, words: v['words']! }, 'Write')),
          ),
          t.look.until
            ? act('look', 'Stop them looking at my account', rest(s, { do: 'let them look', talk: t.id, hours: null }, 'Stop them looking'))
            : act(
                'look',
                'Let them look at my account for a day',
                rest(s, { do: 'let them look', talk: t.id, hours: 24 }, 'Let them look', undefined, true),
              ),
          ...(open ? [act('close', 'It’s solved', rest(s, { do: 'close talk', talk: t.id }, 'Close it'))] : []),
          ...(t.rate === 'open'
            ? [
                act('good', 'That helped', rest(s, { do: 'rate', talk: t.id, good: true }, 'Rate it')),
                act('bad', 'That didn’t help', rest(s, { do: 'rate', talk: t.id, good: false }, 'Rate it')),
              ]
            : []),
        ],
        state === 'waits for you' ? { first: true } : {},
      );
    }
    if (r.status)
      one(
        'status',
        'Is everything working?',
        'status down broken outage trouble',
        room(s, 'help', 'status'),
        val(r.status.read())?.words ?? 'Not known right now',
      );
  }

  function promise(): void {
    const p = plug.promise,
      now = p && val(p.now.read());
    if (!p || !now) return;
    const say = (trade: string | null, times?: number): Do =>
      work(async () => {
        const r = await p.set(trade, times ? { times } : {});
        return 'refused' in r
          ? told(r.words, false)
          : told(r.from === 'now' ? 'It holds from now on.' : 'Written down. You are asked again in the morning.');
      });
    one(
      'promise',
      now.trade ? 'Change what a trade may cost me' : 'Promise what a trade may cost me',
      'promise limit loss a day discipline rule',
      ask(
        'What a trade may cost me',
        [
          field('trade', 'The most one trade may cost', now.trade ?? ''),
          field('times', 'How many of those end my day', String(now.times || 3)),
        ],
        (v) => {
          const n = number(v['trade']!, 'trade'),
            t = Math.round(Number(v['times']));
          return !('n' in n) ? n : t > 0 ? say(n.n, t) : { field: 'times', words: 'That isn’t a number.' };
        },
        { note: 'Less counts at once. More is asked again in the morning.' },
      ),
      now.trade ? `${cash(now.trade)} USDC, ${now.times} a day` : '',
    );
    if (now.trade)
      one(
        'no promise',
        'Take the promise back',
        'promise off none',
        sure('Take the promise back', 'You are asked again in the morning. Until then it holds.', say(null)),
        '',
        { about: ['promise'] },
      );
    if (now.asked?.ready)
      row(
        'do:promise asked',
        `You asked for ${now.asked.trade ? `${cash(now.asked.trade)} USDC a trade` : 'no promise'}. Still?`,
        'promise answer morning',
        '',
        [
          act(
            'yes',
            'Yes',
            work(async () => {
              await p.answer(true);
              return told('Done.');
            }),
          ),
          act(
            'no',
            'No, keep it as it is',
            work(async () => {
              await p.answer(false);
              return told('It stays as it is.');
            }),
          ),
        ],
        { first: true },
      );
  }

  function door(): void {
    if (visitor && !plug.who.read().is.startsWith('unk') && !val(plug.who.read())?.next) {
      one('in', 'Sign in or make an account', 'log in sign up register password code passkey door out logout', room(s, 'door'), '', {
        first: true,
      });
      one('write', 'Write to Support', 'support help contact customer service message', room(s, 'door', 'write'));
    }
  }
}

/** Answers from Help for the words typed. */
export function topics(s: Seen, text: string): Row[] {
  // Without a Help room there is nowhere to read them.
  if (!s.plug.rest || text.trim().length < 3 || !s.places().some((p) => p.id === 'help')) return [];
  return s.plug.rest
    .find(text)
    .slice(0, 3)
    .map((t) => ({
      id: `topic:${t.id}`,
      title: t.title,
      note: t.text[0] ?? '',
      word: null,
      thing: { is: 'step' },
      off: null,
      means: `topic:${t.id}`,
      acts: [
        { id: 'read', title: 'Read it', do: room(s, 'help', t.id) },
        ...(t.go
          ? [
              {
                id: 'go',
                title: t.go.words,
                do: room(
                  s,
                  t.go.to === 'journal' || t.go.to === 'agents' || t.go.to === 'money' || t.go.to === 'desk'
                    ? t.go.to
                    : t.go.to === 'a person'
                      ? 'help'
                      : 'account',
                  // A part of the desk is a recorded trade.
                  t.go.to === 'desk' ? undefined : t.go.to,
                ),
              },
            ]
          : []),
      ],
    }));
}
