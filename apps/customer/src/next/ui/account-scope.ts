/** A late read tells us whose review this is. Only two different confirmed values establish a switch. */
import { useEffect, useState } from 'react';
import { NOT_YET } from '../base/known.ts';
import { useLive } from '../base/use-live.ts';
import type { Draft, Outcome, Plug } from '../plug.ts';
import { scopeOf } from './sent/sent.ts';

function useChanged(value: string | null): boolean {
  const [opened, remember] = useState(value);
  useEffect(() => {
    if (opened === null && value !== null) remember(value);
  }, [opened, value]);
  return opened !== null && value !== null && opened !== value;
}

/** Whoever was signed in here has gone, in this tab or in another one. Somebody who signs in with a review open keeps it. */
function useSignedOut(p: Plug): boolean {
  const who = useLive(p.who);
  const as = who.is === 'known' ? who.value.as : null;
  const [person, saw] = useState(as === 'person');
  useEffect(() => {
    if (as === 'person') saw(true);
  }, [as]);
  return person && as === 'visitor';
}

/** A wallet can switch while its copy is still loading, and the copy can change behind the same wallet.
 * A submitted order keeps its outcome. An unsent confirmation cannot revive even if the first account returns.
 */
export function useReviewChanged(p: Plug, submitted: boolean): boolean {
  const wallets = useLive(p.person?.wallets ?? NOT_YET);
  const copy = useLive(p.copy?.now ?? NOT_YET);
  const looking = useLive(p.looking ?? NOT_YET);
  // A disconnected wallet isn't a switch to a built-in wallet. Forgetting an address doesn't change the standing copy.
  const walletChanged = useChanged(wallets.is === 'known' ? wallets.value.used?.toLowerCase() || null : null);
  const made = copy.is === 'known' && 'made' in copy.value ? copy.value.made : null;
  // Until the exchange has said what it is, there is no copy to ask about: that isn't "their own account" yet, and the kind of money no switch.
  const copyChanged = useChanged(copy.is !== 'known' ? null : made ? String(made.copied) : 'own');
  const viewChanged = useChanged(looking.is === 'known' && looking.value?.state === 'open' ? looking.value.address.toLowerCase() : null);
  const modeChanged = useChanged(p.mode === 'watching' ? 'watching' : 'trading');
  // The review still names what they have, and somebody else may sit here now.
  const signedOut = useSignedOut(p);
  const changed = modeChanged || (p.mode === 'watching' ? viewChanged : walletChanged || copyChanged || signedOut);
  const [retired, retire] = useState(false);
  useEffect(() => {
    if (changed && !submitted) retire(true);
  }, [changed, submitted]);
  return changed || (!submitted && retired);
}

/** What a receipt says in another account than the one that sent the order. */
export const elsewhereWords = (unanswered: boolean): string =>
  unanswered
    ? 'This was sent from your other account and has no response yet. Don’t send it again. Switch back to that account to see what became of it.'
    : 'Switch back to the account that placed this order to see its receipt.';
/**
 * What a receipt on the phone or Home says instead of its figures once another account stands here. What became of an order is read from the account that
 * stands here, so there it would be the trade of that one. Null: it is the same account, or the receipt reads nothing from it.
 */
export function useElsewhere(p: Plug, { draft, out, scope }: { draft: Draft; out: Outcome; scope?: string }): string | null {
  const changed = useReviewChanged(p, true);
  useLive(p.noticeScope ?? NOT_YET);
  const here = scopeOf(p),
    // Where both are known they decide, also when the switch came before its answer and this page opened only afterwards.
    other = scope && here ? scope !== here : changed;
  if (!other || out.result === 'refused') return null;
  return out.result === 'unanswered' ? elsewhereWords(true) : draft.do === 'withdraw' ? null : elsewhereWords(false);
}
