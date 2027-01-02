/** Looks after every order that was just sent, also one that no longer has the line to itself: what goes wrong with it a moment later is still said. */
import { useEffect, useRef, type JSX } from 'react';
import { useFeed, val } from '../desk/core.tsx';
import { memory } from '../desk/after/memory.ts';
import type { Plug } from '../../plug.ts';
import { useLine } from './line.ts';
import { bareIn, isSent, keepUnseen, NO_STOP, PART, REFUSED, type Line, sentOf, useSent, type Sent, type Shown } from './sent.ts';

/** What went well has been read by then. Somebody whose hand or focus is on it still reads. */
const READ_MS = 6_000;
/** So long an order that was placed can be taken back from its line. Afterwards it stands in Open orders like any other. */
const BACK_MS = 12_000;

/** No answer isn't the end: the market is held until the exchange knows. Then the same order is asked for once more, which never sends it twice. */
function useAsksAgain(p: Plug, one: Sent): void {
  const holds = useFeed(p.holds),
    held = holds.is === 'known' ? holds.value.some((h) => h.since >= one.since - 2000) : null,
    waited = useRef(false),
    { sealed, out, asks, id } = one,
    lost = asks && out.result === 'unanswered';
  useEffect(() => {
    if (!lost || held === null) return;
    if (held) {
      waited.current = true;
      return;
    }
    if (!waited.current) return;
    waited.current = false;
    void p.send(sealed).then(
      (answer) => {
        if (answer.result === 'unanswered') return;
        one.settled?.(answer);
        sentOf(p).answered(id, answer);
      },
      // Still none: the line goes on saying so.
      () => sentOf(p).answered(id, out),
    );
  }, [p, lost, held, sealed, out, id, one]);
}
/** The reason of a refusal and what didn't fill stay true. The stop and the position beside them don't. */
const lasts = (fact: Line['facts'][number], { rank }: Line): boolean => rank === REFUSED || fact.tone === 'warn';
function Judge({ p, one, last, still }: { p: Plug; one: Sent; last: boolean; still: boolean }): null {
  const line = useLine(p, one),
    list = sentOf(p),
    says = JSON.stringify(line);
  useAsksAgain(p, one);
  // `line` is a new one at every draw, and the same as long as it says the same.
  useEffect(() => list.says(one.id, JSON.parse(says)), [list, one.id, says]);
  const good = line.is === 'good',
    bare = line.rank === NO_STOP && line.next && 'draft' in line.next && line.next.draft.do === 'protect' ? line.next.draft : null,
    market = bare?.market,
    stop = bare?.stop;
  // It survives a reload, where this list doesn't.
  useEffect(() => {
    if (market && stop) memory(p).bare.set({ market, stop });
  }, [p, market, stop]);
  const unseen = line.is === 'bad' && (line.part || line.rank === PART || line.rank === REFUSED),
    told = JSON.stringify(
      unseen
        ? { at: one.heard, rank: line.rank === REFUSED ? REFUSED : PART, head: line.head, facts: line.facts.filter((x) => lasts(x, line)) }
        : null,
    );
  useEffect(() => keepUnseen(p, { id: one.id, scope: one.scope }, JSON.parse(told)), [p, one.id, one.scope, told]);
  useEffect(() => {
    if (!good || still) return;
    const t = setTimeout(() => list.drop(one.id), last ? (one.back ? BACK_MS : READ_MS) : 0);
    return () => clearTimeout(t);
  }, [list, good, still, last, one]);
  return null;
}
/** `still`: a hand or the focus is on the line, so nothing leaves it. */
export function Judges({ p, still }: { p: Plug; still: boolean }): JSX.Element {
  const { all } = useSent(p),
    list = sentOf(p),
    last = all.at(-1);
  useEffect(() => list.stands(), [list]);
  useEffect(() => {
    if (!last || isSent(last) || last.bad || still) return;
    const t = setTimeout(() => list.drop(last.id), READ_MS);
    return () => clearTimeout(t);
  }, [list, last, still]);
  return (
    <>
      {all.filter(isSent).map((one) => (
        <Judge key={one.id} p={p} one={one} last={one === last} still={still} />
      ))}
    </>
  );
}
/** Somebody has seen it. A missing stop that they leave so isn't asked about again after a reload either. */
export function seen(p: Plug, { of, line }: Shown): void {
  const bare = memory(p).bare,
    left = line.next && 'draft' in line.next && line.next.draft.do === 'protect' ? line.next.draft.market : null,
    now = val(bare.read());
  if (left && now?.market === left) bare.set(null);
  const list = sentOf(p),
    market = bareIn({ of, line }),
    { all, lines } = list.read();
  // The same missing stop was said once for every order into that trade.
  const same = all.filter(
    (x) => x.scope === of.scope && market !== null && bareIn({ of: x, line: lines.get(x.id) ?? line }) === market && lines.has(x.id),
  );
  for (const one of [...same, of]) {
    list.drop(one.id);
    keepUnseen(p, one, null);
  }
}
