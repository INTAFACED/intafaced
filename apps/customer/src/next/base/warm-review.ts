/**
 * A review that begins when the finger comes down on its button, or while a hand rests on it (`whileItRests`). It asks twice, one after the other: our service for the account, then the exchange for the
 * order. Begun with the click, both of them came on top of the press. It only reads and sends nothing, and whoever opens it takes it once.
 */
import type { Draft, Plug, Refused, Reviewed } from '../plug.ts';

/** From the finger to the click, with room for a slow hand. After that the page asks anew. */
const WARM_MS = 1_000;
/** A hand that rested on the button has begun it already. So young it stays, and there is time left for the click. */
const YOUNG_MS = 750;
interface Begun {
  readonly key: string;
  readonly at: number;
  readonly review: Promise<Reviewed | Refused>;
}
const begun = new WeakMap<Plug, Begun>();
const keyOf = (draft: Draft, along?: 'lasts'): string => `${along ?? ''} ${JSON.stringify(draft)}`;

/**
 * Begins it, and gives what drops it again. Null: nothing was begun. An order that was lost and arrived is told by the next review in its market, once: a
 * hand that leaves early wouldn't have seen it, so there the click asks. Closing all of a trade never tells it.
 */
export function beginReview(plug: Plug, draft: Draft | null | undefined, along?: 'lasts'): (() => void) | null {
  if (!draft || !('market' in draft) || plug.mode === 'watching') return null;
  const told = draft.do === 'close' && draft.share === '1' ? undefined : plug.told?.read();
  if (told && 'value' in told && told.value.some((one) => one.reached && one.market === draft.market)) return null;
  const [key, now, was] = [keyOf(draft, along), Date.now(), begun.get(plug)];
  const one: Begun = was?.key === key && now - was.at < YOUNG_MS ? was : { key, at: now, review: plug.review(draft, along) };
  // Whoever takes it hears why it failed. Nobody may.
  one.review.catch(() => undefined);
  begun.set(plug, one);
  return () => {
    if (begun.get(plug) === one) begun.delete(plug);
  };
}

/** The one that was begun for exactly this order, a moment ago. */
export function takeReview(plug: Plug, draft: Draft, along?: 'lasts'): Promise<Reviewed | Refused> | null {
  const one = begun.get(plug);
  if (!one || one.key !== keyOf(draft, along) || Date.now() - one.at > WARM_MS) return null;
  begun.delete(plug);
  return one.review;
}

/** The review somebody pressed for: the one that was begun for it, or a new one. */
export function openReview(plug: Plug, draft: Draft, along?: 'lasts'): Promise<Reviewed | Refused> {
  const review = takeReview(plug, draft, along) ?? plug.review(draft, along);
  plug.tried?.(draft, review);
  return review;
}
