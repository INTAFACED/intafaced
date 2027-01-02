/** Paying somebody, asking for money and sharing a bill are one form: an amount, who, and what for. What it holds and what it comes to. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { clockTime, dayIn } from '../../../shared/time.ts';
import { noBetter } from '../../base/cents.ts';
import { unsureIn } from '../../base/command/numbers.ts';
import { cmp, isDec, neg } from '../../base/dec.ts';
import { useFrozen } from '../../base/frozen.ts';
import { STOPPED } from '../../base/stopped.ts';
import type { Dec, Refused, Time } from '../../plug.ts';
import type { AskDraft, Every, Payee, PayDraft, PayItem, PayNow, PayProblem } from '../../plug/pay.ts';
import { useSpeech, type Speech } from '../../speech/speech.ts';
import { useOn } from '../columns/kept.ts';
import { useKnown, usePlug } from '../columns/kit.tsx';
import type { PayWay } from '../../base/pay-said.ts';
import { useLack } from './acts.ts';
import { putAs } from './elsewhere.ts';
import { inWholeCents, sameFor, sharesOf, type Shares } from './shares.ts';
import { FROZEN, at, dayOf, keyOf, nothingMoved, openSays, short, sum } from './words.ts';

export interface PayAsked {
  way?: PayWay;
  who?: readonly Payee[];
  /** As a sentence said them. Each is looked up, and nobody is chosen where two are called that. */
  names?: readonly string[];
  amount?: Dec;
  note?: string;
  every?: Every;
  link?: boolean;
  me?: boolean;
  times?: number;
  /** The till pays a supplier: the form asks for the invoice, and says when it was paid before. `simulated`: with money that isn't real. */
  supplier?: 'simulated' | 'real';
  /** When its form was opened first. One form is one payment, so a form that comes back filled in stays that one, and nothing goes out twice. */
  opened?: Time;
}
/** The form that a payment under review was filled in with. */
export const askedOf = (d: Exclude<PayDraft, { do: 'answer' }>): PayAsked => ({
  way: 'pay',
  amount: d.amount,
  opened: d.opened,
  ...(d.note ? { note: d.note } : {}),
  ...(d.do === 'link' ? { link: true } : { who: [d.to] }),
  ...(d.do === 'repeat' ? { every: d.every, times: d.times } : {}),
});
/** A name that was typed and isn't somebody yet. */
export interface Hunted {
  name: string;
  is: 'looking' | 'nobody' | 'which' | 'failed';
  /** Who it can be. */
  of: readonly Payee[];
  words: string;
}
const HANDLE = /^[a-zA-Z0-9_]{3,32}$/;
const bare = (t: string): string => t.trim().replace(/^@/, '').toLowerCase();
/** Whose handle begins like that, among those they know. */
export const beginsLike = (people: readonly Payee[], typed: string): readonly Payee[] => {
  const t = bare(typed);
  return t ? people.filter((p) => keyOf(p).startsWith(t) || !!p.was?.toLowerCase().startsWith(t)) : [];
};
const isRefused = (x: Payee | null | Refused): x is Refused => !!x && 'refused' in x;
/** More would no longer be a bill among friends. */
export const MOST_PEOPLE = 20;
/** Lookups are counted, so a name is asked for once somebody rests, or at once on Enter. */
const RESTS_MS = 650;
/** How many times a repeat goes when it is chosen, and at most: each is agreed to at the start, so it has an end. */
export const MOST_TIMES = 12;
const FIRST_TIMES: Record<Every, number> = { day: 7, week: 4, month: 12 };

const invoiceOf = (note: string | null): string =>
  (note ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
/** What went to this supplier for the same invoice, the newest first, however its number was written. What never left isn't among it. */
export const paidFor = (items: readonly PayItem[], to: Payee, invoice: string): PayItem | null => {
  const wanted = invoiceOf(invoice);
  if (!wanted) return null;
  const same = (x: PayItem): boolean =>
    x.kind === 'payment' && x.way === 'out' && !!x.who && !x.who.other && keyOf(x.who) === keyOf(to) && invoiceOf(x.note) === wanted;
  return items.find((x) => same(x) && !nothingMoved(x) && x.state !== 'not paid') ?? null;
};

/** Where a form leads with something that isn't a name. `line`: null where the Pay room doesn't run. */
export interface Leads {
  address(to: { to: string; amount?: Dec; note?: string }): void;
  line: ((text: string) => void) | null;
}
export function usePayForm(asked: PayAsked, leads: Leads) {
  const plug = usePlug(),
    pay = plug.pay!,
    isFrozen = useFrozen(plug),
    speech = useSpeech(),
    { say, money } = speech,
    now = useKnown(pay.now),
    listed = useKnown(pay.people),
    people = listed ?? [],
    items = useKnown(pay.items);
  const [way, go] = useState<PayWay>(asked.way ?? 'pay'),
    [text, type] = useState(asked.amount ?? ''),
    [picked, choose] = useState<readonly Payee[]>(asked.who ?? []),
    [hunted, hunt] = useState<readonly Hunted[]>(() =>
      (asked.names ?? []).slice(0, MOST_PEOPLE).map((name) => ({ name, is: 'looking' as const, of: [], words: 'Looking…' })),
    ),
    [note, write] = useState(asked.note ?? ''),
    [every, setEvery] = useState<Every | null>(asked.every ?? null),
    [times, setTimes] = useState(asked.times ?? FIRST_TIMES[asked.every ?? 'week']),
    [link, setLink] = useState(asked.link ?? false),
    [me, withMe] = useState(asked.me ?? true),
    [own, set] = useState<ReadonlyMap<string, string>>(new Map()),
    [query, seek] = useState(''),
    [hit, found] = useState<{ query: string; is: Payee | null | Refused } | null>(null),
    [looking, look] = useState(''),
    /** Whoever is chosen, looked up because money would be brought over for them. */ [seen, see] = useState<{
      key: string;
      is: Payee | null | Refused;
    } | null>(null),
    [opened] = useState(() => asked.opened ?? Date.now()),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const drop = (p: Payee): void => {
    // They may switch it on meanwhile, so choosing them again asks again.
    ask.current.delete(p.handle);
    see(null);
    choose((all) => all.filter((x) => keyOf(x) !== keyOf(p)));
    set((o) => new Map([...o].filter(([k]) => k !== keyOf(p))));
  };
  const add = (p: Payee): void => {
    choose((all) =>
      way === 'pay' || way === 'ask' ? [p] : all.some((x) => keyOf(x) === keyOf(p)) || all.length >= MOST_PEOPLE ? all : [...all, p],
    );
    if (way === 'pay') setLink(false);
    seek('');
    found(null);
  };
  /** Everybody who is chosen, looked up again: a name can be another person's since. */
  const lookAnew = async (): Promise<void> => {
    const all = meant ? [meant] : picked;
    const now = await Promise.all(all.map(async (p) => [keyOf(p), await pay.find(p.handle).catch(() => null)] as const));
    if (!alive.current) return;
    const is = new Map(now.flatMap(([k, p]) => (p && !isRefused(p) ? [[k, p] as const] : [])));
    ask.current.clear();
    choose(all.map((p) => is.get(keyOf(p)) ?? p));
    if (meant) seek('');
  };
  const ask = useRef(new Map<string, Promise<Payee | null | Refused>>());
  const find = (handle: string): Promise<Payee | null | Refused> => {
    const was = ask.current.get(handle);
    if (was) return was;
    const next = pay
      .find(handle)
      .catch((): Refused => ({ refused: 'next.no_answer', words: say('{name} can’t be looked up right now.', { name: `@${handle}` }) }));
    ask.current.set(handle, next);
    // One that failed is worth asking again.
    void next.then((x) => isRefused(x) && ask.current.delete(handle));
    return next;
  };

  // Each name of a sentence, once: somebody they know by exactly that handle, else whoever has it.
  const begun = useRef(new Set<string>());
  useOn([hunted, listed, pay], () => {
    if (listed === null) return;
    for (const { name, is } of hunted) {
      if (is !== 'looking' || begun.current.has(name)) continue;
      begun.current.add(name);
      const t = bare(name),
        near = beginsLike(listed, t),
        same = near.find((p) => keyOf(p) === t),
        over = (p: Payee): void => {
          choose((all) => (all.some((x) => keyOf(x) === keyOf(p)) ? all : [...all, p]));
          hunt((all) => all.filter((x) => x.name !== name));
        },
        stays = (next: Omit<Hunted, 'name'>): void => hunt((all) => all.map((x) => (x.name === name ? { ...next, name } : x)));
      if (same) over(same);
      else if (!HANDLE.test(t))
        stays(
          near.length
            ? { is: 'which', of: near, words: 'Who do you mean?' }
            : { is: 'nobody', of: [], words: 'That can’t be a handle. Type theirs, or leave it out.' },
        );
      else
        void find(t).then((x) => {
          if (!alive.current) return;
          const is = x && !isRefused(x) ? x : null;
          // Somebody they never paid has just this name, and somebody they know has nearly the same: only the person can say who is meant.
          if (is && !near.length) over(is);
          // Asking moves nothing, and who is asked stands in the form: the one they know who is nearly called that is who they mean.
          else if (!x && near.length === 1 && asked.way !== 'pay') over(near[0]!);
          else if (is || near.length) stays({ is: 'which', of: is ? [...near, is] : near, words: 'Who do you mean?' });
          else if (x && isRefused(x)) stays({ is: 'failed', of: [], words: x.words });
          else
            stays({
              is: 'nobody',
              of: [],
              words: 'No one found with that handle. They switch it on in their account, or you send them a link.',
            });
        });
    }
  });

  const noneAs = (handle: string): string =>
    say('Nobody can be found as {name}. They switch it on in their account, or you send them a link.', { name: `@${handle}` });
  const typed = isDec(text) && cmp(text, '0') > 0 ? text : null;
  // What is typed in the field: at once among those they know, and once they rest, by the whole handle.
  const q = bare(query),
    chosen = (p: Payee): boolean => picked.some((x) => keyOf(x) === keyOf(p)),
    near = beginsLike(people, q).filter((p) => !chosen(p)),
    exactly = near.some((p) => keyOf(p) === q);
  const lookUp = (): void => {
    if (!HANDLE.test(q) || exactly) return;
    look(q);
    void find(q).then((is) => {
      if (alive.current) found({ query: q, is });
    });
  };
  useOn([q, exactly, pay], () => {
    if (!HANDLE.test(q) || exactly) return;
    const t = setTimeout(lookUp, RESTS_MS);
    return () => clearTimeout(t);
  });
  /** A wallet address in the field for a name. It is paid once, from a form of its own, with all that stands in this one. */
  const put = putAs(query),
    outside = put?.is === 'address' ? put.to : null,
    stays =
      outside === null
        ? null
        : way !== 'pay'
          ? 'A wallet address can’t be asked for money. Use their name.'
          : asked.supplier === 'simulated'
            ? say('A wallet address can’t be paid here. Use their name.')
            : every
              ? say('A wallet address is paid once. Turn the repeat off to go on.')
              : null;
  useOn([outside !== null && stays === null], () => {
    if (outside === null || stays !== null) return;
    seek('');
    leads.address({ to: outside, ...(typed ? { amount: typed } : {}), ...(note.trim() ? { note: note.trim() } : {}) });
  });
  /** Takes what was pasted anywhere in the form. False: the field it was pasted into keeps it. */
  const hears = (text: string, field: 'name' | 'note' | 'other'): boolean => {
    const is = putAs(text);
    if (
      !is ||
      asked.supplier === 'simulated' ||
      (field !== 'name' && (picked.length > 0 || link)) ||
      (field === 'note' && is.is !== 'address')
    )
      return false;
    if (is.is === 'line') {
      if (!leads.line) return false;
      leads.line(is.text);
    } else seek(is.is === 'person' ? is.name : is.to);
    return true;
  };
  const mine = hit?.query === q ? hit.is : undefined,
    fresh = mine && !isRefused(mine) && !chosen(mine) && !near.some((p) => keyOf(p) === keyOf(mine)) ? [mine] : [],
    hits = [...near, ...fresh].slice(0, 5),
    none = !q
      ? null
      : stays
        ? stays
        : /^0x[0-9a-f]{5,}$/.test(q)
          ? say('A wallet address has 42 characters. This one has {n}.', { n: q.length })
          : hits.length
            ? null
            : /[^a-z0-9_]/.test(q)
              ? say('A handle has letters, digits and _ only.')
              : q.length < 3
                ? null
                : mine === undefined
                  ? looking === q
                    ? say('Looking…')
                    : null
                  : isRefused(mine)
                    ? mine.refused === 'next.no_answer'
                      ? mine.words
                      : speech.no(mine.refused, mine.words)
                    : mine === null
                      ? noneAs(q)
                      : say('Already in it.');

  /** A whole handle that is exactly one person's, with nobody else who could be meant: that says who, without a press on their row. */
  const sole = way !== 'split' && !link && !stays && picked.length === 0 && hits.length === 1 ? hits[0]! : null,
    meant = sole && keyOf(sole) === q && !sole.other && !sole.was ? sole : null;
  const who = useMemo((): readonly Payee[] => (meant ? [meant] : picked), [meant, picked]);

  const amount = typed && inWholeCents(typed) ? typed : null;
  const shares: Shares | null = useMemo(() => {
    if (way === 'pay' || !amount || !who.length) return null;
    if (way === 'ask') return { mine: null, each: new Map([[keyOf(who[0]!), amount]]), left: '0' };
    // One share that can mean two amounts holds up all of them.
    if (who.some((p) => unsureIn(own.get(keyOf(p)) ?? '') !== null)) return null;
    const fixed = new Map([...own].flatMap(([k, t]) => (isDec(t) && cmp(t, '0') >= 0 && inWholeCents(t) ? [[k, t] as const] : [])));
    return sharesOf(amount, who.map(keyOf), me, fixed);
  }, [way, amount, who, me, own]);
  const said = note.trim() ? { note: note.trim() } : {},
    to = who[0];
  const supplier = way === 'pay' && !link ? asked.supplier : undefined;
  const draft: PayDraft | null =
    way !== 'pay' || !amount
      ? null
      : link
        ? { do: 'link', amount, days: LINK_DAYS, opened, ...said }
        : !to
          ? null
          : every
            ? { do: 'repeat', to, amount, every, times, opened, ...said }
            : { do: 'pay', to, amount, opened, ...said, ...(supplier ? { supplier: true } : {}) };
  const request: AskDraft | null =
    way === 'pay' || !amount || !shares || hunted.length
      ? null
      : { from: who.map((p) => ({ who: p, amount: shares.each.get(keyOf(p))! })), total: amount, opened, ...said };
  const problems: readonly PayProblem[] = (draft ? pay.look(draft) : []).map((p) => ({ ...p, words: inTheWay(p, now, amount, speech) })),
    stops = (field: PayProblem['field'], words: string): PayProblem => ({ field, words, weight: 'stops' }),
    /** What it would take from the wallet, where nothing but the amount can be in its way. */
    takes =
      draft && !isFrozen && now?.stopped !== true && !problems.some((p) => p.field !== 'amount' && p.weight === 'stops') && !to?.noWallet
        ? amount
        : null,
    lack = useLack(takes),
    /** Bringing money over costs something, and the review would refuse a name that can't be found: so the name is looked up before that is offered. */
    asksFor = lack !== null && !link && to ? to : null,
    saw = to && !link && seen?.key === keyOf(to) ? seen.is : undefined,
    zero = request?.from.find((x) => cmp(x.amount, '0') <= 0);
  useOn([asksFor && keyOf(asksFor), pay], () => {
    if (!asksFor) return;
    const key = keyOf(asksFor);
    void find(asksFor.handle).then((is) => {
      if (alive.current) see({ key, is });
    });
  });
  /** The first thing that is in the way, in words. What is only not filled in yet is said by the button. */
  const byThem = way === 'pay' && !isFrozen && now?.stopped === true,
    stopped = way === 'pay' && (isFrozen || byThem),
    bad: PayProblem | undefined = stopped
      ? stops('account', say(byThem ? STOPPED : FROZEN))
      : typed && !amount
        ? stops('amount', speech.lang === 'en' ? partly(typed) : say('A payment has no part of a cent.'))
        : shares && cmp(shares.left, '0') < 0
          ? stops('amount', `The shares come to ${sum(neg(shares.left))} more than the bill.`)
          : shares && cmp(shares.left, '0') > 0
            ? stops('amount', `${sum(shares.left)} of the bill is nobody’s yet.`)
            : zero
              ? stops('to', `${at(zero.who)} would be asked for nothing. Take them out, or give them a share.`)
              : way === 'pay' && !link && to?.noWallet
                ? stops('to', say('{name} has no wallet yet, so nothing can arrive.', { name: at(to) }))
                : way === 'pay' && to && saw === null
                  ? stops('to', noneAs(to.handle))
                  : (problems.find((p) => p.weight === 'stops') ?? problems[0]);
  const paidBefore = supplier && to && said.note && items ? paidFor(items, to, said.note) : null;
  const unclear = (p: Payee): boolean => unsureIn(own.get(keyOf(p)) ?? '') !== null;
  /** What is still to be filled in, as the button says it. Null: all of it is. */
  const missing =
    hunted.length > 0
      ? hunted.some((h) => h.is === 'looking')
        ? 'Looking for them'
        : `Say who ${hunted[0]!.name} is`
      : !typed
        ? say('Say how much')
        : !(link && way === 'pay') && !who.length
          ? supplier
            ? say('Say which supplier')
            : say('Say who')
          : supplier && !said.note
            ? say('Say which invoice')
            : asksFor && saw === undefined
              ? say('Looking…')
              : way !== 'pay' && who.some(unclear)
                ? 'Which amount do you mean?'
                : null;
  const same = shares && sameFor(shares),
    // None while the amount can't be asked for: then the button names nobody's figure.
    asks = shares && to && shares.each.get(keyOf(to));
  return {
    now,
    people,
    way,
    turn(next: PayWay) {
      go(next);
      if (next !== 'split') {
        choose((all) => all.slice(0, 1));
        set(new Map());
      }
      if (next !== 'pay') {
        setLink(false);
        setEvery(null);
      }
    },
    text,
    type,
    amount,
    /** Whoever was pressed. The one that `draft` goes to can also be a whole name that stands in the field (`meant`). */
    who: picked,
    meant,
    toggle: (p: Payee) => (chosen(p) ? drop(p) : add(p)),
    chosen,
    add,
    drop,
    hunted,
    /** One of those it can be, or null to leave the name out. */
    settle(h: Hunted, p: Payee | null) {
      hunt((all) => all.filter((x) => x !== h));
      if (p) choose((all) => (all.some((x) => keyOf(x) === keyOf(p)) ? all : [...all, p]));
    },
    note,
    write,
    every,
    /** A repeat goes from the wallet we made. One that is chosen already stays in sight, so that it can be put back. */
    oftens: !now?.brought || every !== null,
    times,
    setTimes,
    repeat(next: Every | null) {
      setEvery(next);
      if (next) setTimes(FIRST_TIMES[next]);
    },
    link,
    byLink(on: boolean) {
      setLink(on);
      if (on) {
        choose([]);
        setEvery(null);
      }
    },
    me,
    withMe,
    own,
    /** A share of somebody's own. Null: an equal one again. */
    share: (p: Payee, t: string | null) =>
      set((o) => (t === null ? new Map([...o].filter(([k]) => k !== keyOf(p))) : new Map(o).set(keyOf(p), t))),
    query,
    seek,
    lookUp: () => {
      if (!hears(query, 'name')) lookUp();
    },
    hears,
    lookAnew,
    hits,
    none,
    shares,
    same,
    /** All that stands in it, to open it once more as it is. */
    filled: {
      way,
      who,
      opened,
      link,
      ...(typed ? { amount: typed } : {}),
      ...(note ? { note } : {}),
      ...(every ? { every, times } : {}),
      ...(asked.supplier ? { supplier: asked.supplier } : {}),
    } satisfies PayAsked,
    draft: draft && !missing && bad?.weight !== 'stops' && !hunted.length ? draft : null,
    request: request && bad?.weight !== 'stops' ? request : null,
    bad,
    /** Nothing goes out now, so nothing says how much could. */
    stopped,
    /** They stopped it themselves, and no freeze is in the way: so one page lets it go again. */
    byThem,
    /** The same as `takes`, and nothing where nobody can be paid by that name. */
    short: saw === null ? null : takes,
    missing,
    supplier,
    /** Said under the invoice before it is paid a second time. Null: nobody knows of a first time. */
    paidBefore: paidBefore
      ? paidBefore.state === 'arrived'
        ? say('You already paid {name} {amount} for this invoice, {day}.', {
            name: at(to!),
            amount: money(sum(paidBefore.amount)),
            day: speech.date(dayOf(paidBefore.at), paidBefore.at),
          })
        : openSays(paidBefore, speech)
      : null,
    /** What a press on the button does, in words. */
    does:
      missing ??
      (way === 'pay'
        ? paidBefore
          ? say('Review a second payment')
          : say('Review')
        : who.length === 1
          ? `Ask ${at(to!)}${asks ? ` for ${short(asks)}` : ''}`
          : `Ask ${who.length} people for ${same ? `${short(same)} each` : 'their share'}`),
  };
}
export type PayForm = ReturnType<typeof usePayForm>;
/** So long a link can be collected, and so long an ask can be paid. */
export const LINK_DAYS = 7;
/** What the engine finds in the way, in the language of the form: from the same figures, because it says it in English only. */
function inTheWay({ field, words }: PayProblem, now: PayNow | null, amount: Dec | null, speech: Speech): string {
  const { lang, say, money, heard } = speech;
  if (lang === 'en') return words;
  if (now?.cant) return heard(now.cant);
  if (field !== 'amount') return say('Payments can’t go out right now.');
  if (now?.brought && now.most) return say('{amount} in {wallet}', { amount: money(sum(noBetter(now.most))), wallet: now.brought });
  if (now?.most === '0') return say('There are no dollars in your wallet.');
  if (now?.most && amount && cmp(amount, now.most) > 0)
    return say(now.saved ? 'You can pay with {amount} now, your savings included.' : 'Your wallet has {amount}.', {
      amount: money(sum(noBetter(now.most))),
    });
  return now ? limitWords(now, speech) : say('Your limit lets nothing more go now.');
}
/** What their limit for 24 hours lets go now, and when more can. The engine says it in English, and here the same figures say it. */
export function limitWords({ today, keeps }: PayNow, { lang, say, money, date }: Speech): string {
  if (lang === 'en' && keeps) return keeps.words;
  const { left = '0', more = null } = today ?? {},
    next = more && dayIn(more.from) !== dayIn(Date.now()) ? `${date(dayOf(more.from), more.from)}, ` : '';
  return [
    left === '0'
      ? say('Your limit lets nothing more go now.')
      : say('Your limit lets {amount} go now.', { amount: money(sum(noBetter(left))) }),
    more ? say('More from {when}: {amount}.', { when: next + clockTime(more.from), amount: money(sum(noBetter(more.amount))) }) : '',
  ]
    .filter(Boolean)
    .join(' ');
}
/** "1.250" is 1250 in half of the world and 1.25 in the other. */
function partly(x: Dec): string {
  const [whole = '', part = ''] = x.split('.');
  return part.length === 3 && whole !== '0' && whole.length < 4
    ? `This can be ${whole}${part} or ${whole}.${part}. Write it without the point, or with two digits after it.`
    : 'A payment has no part of a cent.';
}
/** Why the wallet that was to pay can't, where it isn't connected any more: both ways on stand in the place of the button. */
export const cutNow = (f: Pick<PayForm, 'way' | 'stopped' | 'now'>): string | undefined =>
  f.way === 'pay' && !f.stopped && f.now?.shut ? f.now.cant : undefined;
