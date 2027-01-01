/** What somebody does in this room, the same on the desktop and on the phone. It only ever asks for a reading: nothing here follows or trades. */
import { noBetter } from '../../base/cents.ts';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { addressIn, followLook, followRuns } from '../../base/follow-of.ts';
import { cmp, isDec } from '../../base/dec.ts';
import { NOT_YET, someRead } from '../../base/known.ts';
import { useLive } from '../../base/use-live.ts';
import { COPY_PART } from '../../places.ts';
import type { Known, Plug } from '../../plug.ts';
import type { FollowExample, FollowLook, FollowNo, FollowPart, FollowTerms } from '../../plug/follow.ts';
import { useKept, useOnLayout } from '../columns/kept.ts';
import { known } from '../columns/trail.ts';
import { wrongWords } from './words.ts';

/** What a visitor pasted before they went to sign in. It comes back into the field, once and within minutes, and nothing begins by it. */
let carried: { readonly text: string; readonly until: number } | null = null;
const CARRIED_MS = 10 * 60_000;
const carriedNow = (): string => (carried && Date.now() < carried.until ? carried.text : '');
export const USUAL: FollowTerms = { money: '1000', days: 90, delaySeconds: 10, atStart: 'leave', size: 'careful', stop: null };
const LEAST = '10',
  MOST = '1000000';
export const moneyWrong = (money: string): boolean => !isDec(money) || cmp(money, LEAST) < 0 || cmp(money, MOST) > 0;

export function useFollow(plug: Plug, part: FollowPart, door: () => void) {
  const who = known(useLive(plug.who)),
    as = who?.as,
    whose = known(useLive(part.whose));
  useLive(plug.nextDoor ?? NOT_YET);
  /** Known to be away. While nobody knows, nothing is said about it. */
  const away = followRuns(plug) === false;
  const copies = useLive(part.copies?.all ?? NOT_YET);
  const looks = useLive(part.looks),
    rows = known(looks) ?? [];
  const [text, setText] = useState(carriedNow),
    [terms, setTerms] = useState<FollowTerms>(USUAL),
    [no, setNo] = useState<string | null>(null),
    [busy, setBusy] = useState<'ask' | 'forget' | null>(null),
    [said, setSaid] = useState<string | null>(null),
    /** Undefined: they have chosen nothing, and the newest look lies open. Null: the examples do. */ [chosen, choose] = useState<
      string | null | undefined
    >(undefined),
    [example, setExample] = useState<FollowExample>('holder'),
    [last, setLast] = useState(whose),
    /** Counts who sat here before. */ [seat, setSeat] = useState(0);
  // Somebody else sits here now, or nobody. Nothing the last person wrote, chose or was told stays, not even for one picture.
  const isOther = whose !== null && last !== null && last !== '' && whose !== last;
  if (whose !== null && whose !== last) {
    setLast(whose);
    if (isOther) {
      setSeat(seat + 1);
      setText('');
      setTerms(USUAL);
      setNo(null);
      setBusy(null);
      setSaid(null);
      choose(undefined);
      setExample('holder');
    }
  }
  // Whoever is in has their words in the field by now, and nobody after them finds these.
  useEffect(() => {
    if (as === 'person') carried = null;
  }, [as]);
  const newest = rows[0]?.id ?? null,
    at = chosen === undefined || isOther ? newest : chosen,
    look: Known<FollowLook> = useLive(useKept([part, at, example], () => (at ? part.look(at) : part.example(example)))),
    now = known(look);
  const here = useRef(true),
    /** Which question they stand at. After another one an answer to the last changes nothing any more. */ turn = useRef(0);
  // An answer that is still on its way belongs to whoever asked.
  useOnLayout([seat], () => void turn.current++);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);

  function signIn(from: string): void {
    // Only a visitor's own. Of somebody whose sign-in ran out nothing waits here for whoever comes next.
    if (as === 'visitor') carried = { text: from, until: Date.now() + CARRIED_MS };
    door();
  }
  function open(id: string | null | undefined): void {
    turn.current++;
    setBusy(null);
    setNo(null);
    setSaid(null);
    choose(id);
  }
  // A notice led here. Whoever has to sign in first finds it open afterwards.
  const led = useSyncExternalStore(followLook.watch, followLook.read, followLook.read);
  useEffect(() => {
    if (!led || as !== 'person' || !whose) return;
    // A copy lies open with the answer it rests on, and only the list of copies says which that is.
    const isCopy = led.startsWith(COPY_PART);
    if (isCopy && (copies.is === 'loading' || looks.is === 'loading')) return;
    followLook.set(null);
    if (!isCopy) return open(led);
    const copy = known(copies)?.find((one) => one.id === led.slice(COPY_PART.length));
    if (!copy) return;
    const isTheirs = (one: { address: string }): boolean => one.address.toLowerCase() === copy.address.toLowerCase();
    const answers = someRead(looks);
    const row = answers.find((one) => one.id === copy.look) ?? answers.find(isTheirs);
    if (row) return open(row.id);
    // They deleted that answer. With a new one about the same trader the copy lies open again.
    setText(copy.address);
  }, [led, as, whose, copies, looks]);
  /** One question about an address. The same one again is the same look, so asking twice costs nothing. */
  async function ask(from: string, how: FollowTerms, again = false): Promise<void> {
    if (busy || away) return;
    const address = addressIn(from);
    if (!address) return setNo(wrongWords(from));
    if (moneyWrong(how.money)) return setNo('Choose an amount between $10 and $1,000,000.');
    if (as === 'visitor') return signIn(from);
    const mine = ++turn.current;
    setBusy('ask');
    setNo(null);
    setSaid(null);
    const done = await part
      .ask(address, { ...how, money: noBetter(how.money) }, again)
      .catch((): FollowNo => ({ ok: false, words: 'That didn’t work, and nothing was read. Try again.' }));
    if (turn.current !== mine) return;
    setBusy(null);
    if (done.ok) {
      setText('');
      choose(done.value);
    }
    // The door never opens over another room.
    else if (done.door && here.current) signIn(from);
    else setNo(done.words);
  }
  /** The numbers stand beside the field. With a trader open, another number is another question about them. */
  function set(next: Partial<FollowTerms>): void {
    const all = { ...terms, ...next };
    setTerms(all);
    setNo(null);
    if (at && now && !text.trim() && !moneyWrong(all.money)) void ask(now.address, all);
  }
  // What lies open was asked with its own numbers, and the ones beside the field are those.
  const of = now?.id;
  const shown = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!now || !at || shown.current === of) return;
    shown.current = of;
    setTerms(now.terms);
  }, [now, of, at]);

  return {
    text,
    terms,
    /** Something to ask: an address in the field, or another amount for the trader that lies open. A phone's number keys have no Enter. */
    asks: text.trim() !== '' || (at !== null && now !== null && !(isDec(terms.money) && cmp(terms.money, now.terms.money) === 0)),
    no,
    busy,
    said,
    away,
    isVisitor: as === 'visitor',
    looks,
    rows,
    at,
    look,
    now,
    /** Made-up traders show what somebody gets, until they have looked at one themselves. */
    example: at === null ? example : null,
    /** The list of a person isn't here yet, so nobody knows whether they looked at one before. */
    begins: chosen === undefined && as === 'person' && looks.is === 'loading',
    say(next: string): void {
      setText(next);
      setNo(null);
    },
    /** A whole address that is pasted is a question: it is read at once. What is wrong with one is said as soon, or it looks as if it were being read. */
    paste(next: string): boolean {
      const isWhole = addressIn(next) !== null;
      if (!isWhole && (text.trim() || !/0x/i.test(next))) return false;
      setText(next.trim());
      if (!isWhole) {
        setNo(wrongWords(next));
        return true;
      }
      void ask(next, terms);
      return true;
    },
    go: (): void => void ask(text.trim() || (at && now?.address) || '', terms),
    type: (money: string): void => {
      setTerms((was) => ({ ...was, money }));
      setNo(null);
    },
    set,
    again: (): void => {
      if (at && now) void ask(now.address, now.terms, true);
    },
    open,
    /** Somebody else, with the numbers of the trader that lies open. Those of a made-up one are nobody's choice, so then the ones beside the field count. */
    goOn: (address: string): void => void ask(address, at && now ? now.terms : terms),
    show: (one: FollowExample): void => {
      open(null);
      setExample(one);
    },
    async forget(): Promise<void> {
      if (!at || !now || busy) return;
      const mine = ++turn.current;
      setBusy('forget');
      const gone = await part.forget(now.id).catch((): FollowNo => ({ ok: false, words: 'That didn’t work. Try again.' }));
      if (turn.current !== mine) return;
      setBusy(null);
      if (!gone.ok) return setNo(gone.words);
      choose(null);
      setSaid('Deleted, with all that was read about them.');
    },
  };
}
export type Follow = ReturnType<typeof useFollow>;
