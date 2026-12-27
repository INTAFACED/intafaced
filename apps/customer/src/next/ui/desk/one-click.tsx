/**
 * One-click trading on perpetuals: off until the person switches it on, kept for the account that stands here, in this browser. While it is on, a press
 * on the ticket's own key sends what `base/at-once.ts` allows, and the key says so. It is the same review, read and sent by that press (`Review.tsx`).
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { AT_ONCE_MOST, reviewedFirst, type ReviewedFor } from '../../base/at-once';
import { cmp } from '../../base/dec';
import type { Draft, Market, Reviewed } from '../../plug';
import { Card } from './card';
import { called, cash, useDeskEvents, useFeed, usePlug, useShell, useStored } from './core';
import { Switch } from './look';
import { asMeant, type Plan } from './parts/plan';

const MOST = cash(AT_ONCE_MOST).replace(/\.00$/, '');
/** What was agreed to, with its amount. Other words need another yes, so they need another name. */
const AGREED = `sends limit orders up to ${MOST} on perpetuals without a review`;
const SENTENCE = `On perpetuals, one press on the order key sends your limit order, up to ${MOST}, straight to the exchange without its review. The key then ends in “now”. Every other order still opens its review.`;

export interface OneClick {
  /** Not on somebody else's account, and not in a replay. */
  readonly offered: boolean;
  readonly on: boolean;
  /** As it stands now, also when another tab of this browser has changed it. */
  now(): boolean;
  /** On asks first, off is off. */
  press(): void;
}
export function useOneClick(): OneClick {
  const p = usePlug(),
    { popup, tell } = useShell(),
    [kept, keep, now] = useStored<string | null>('one-click', null),
    offered = p.mode !== 'watching' && p.replayAt === undefined && p.replayUntil === undefined;
  return {
    offered,
    on: offered && kept === AGREED,
    now: () => offered && now() === AGREED,
    press() {
      if (now() !== AGREED) return popup('oneClick');
      keep(null);
      tell('One-click trading is off. Every order opens its review.', true);
    },
  };
}
export function OneClickSwitch() {
  const { offered, on, press } = useOneClick();
  if (!offered) return null;
  return (
    <div className="facts ticketPreferences">
      <Switch label="One-click trading" on={on} change={press} />
      <small>{on ? `One press sends a limit order up to ${MOST} on perpetuals.` : 'Off: every order opens its review.'}</small>
    </div>
  );
}
/** The one sentence that says what changes, before it does. */
export function OneClickAsk() {
  const { popup, tell } = useShell(),
    [, keep] = useStored<string | null>('one-click', null);
  return (
    <Card title="One-click trading">
      <p className="statement">{SENTENCE}</p>
      <div className="confirmFoot">
        <button data-start onClick={() => popup(null)}>
          Keep it off
        </button>
        <button
          className="primary"
          onClick={() => {
            keep(AGREED);
            popup(null);
            tell('One-click trading is on for perpetuals.', true);
          }}
        >
          Turn it on
        </button>
      </div>
    </Card>
  );
}

/** Asked right before it leaves. Null: it goes. `review`: its review opens. Words: nothing was sent, and why. */
export type StillMeant = (read: Reviewed) => 'review' | { readonly words: string } | null;

interface Sending {
  /** Each press is an order of its own. */
  readonly id: number;
  readonly draft: Draft;
  readonly still: StillMeant;
  /** It has something that a person has to read or decide: then it is the open review. */
  readonly loud: boolean;
}
/** The desk's one order that goes out at one press. It has no window, so nothing that is pressed meanwhile takes it away. */
export function useSending() {
  const [once, set] = useState<Sending | null>(null),
    now = useRef(once),
    pressed = useRef(0);
  now.current = once;
  const [does] = useState(() => {
    const to = (next: Sending | null) => {
      // Two presses can come before React draws again.
      now.current = next;
      set(next);
    };
    return {
      /** However often it is pressed, it is one order until that one has its answer. */
      begin: (draft: Draft, still: StillMeant) => {
        if (!now.current) to({ id: ++pressed.current, draft, still, loud: false });
      },
      loud: () => {
        if (now.current) to({ ...now.current, loud: true });
      },
      end: () => to(null),
      isLoud: () => !!now.current?.loud,
    };
  });
  return { once, ...does };
}

const WHY: Readonly<Record<ReviewedFor, string>> = {
  market: 'One-click sends limit orders only',
  several: 'One-click sends one plain limit order only',
  loss: 'One-click needs a size, and no exit',
  stop: 'With an exit, the review opens',
  target: 'With an exit, the review opens',
  leverage: 'This sets your leverage first, so the review opens',
  price: 'No fresh price, so the review opens',
  worth: `Over ${MOST}, the review opens`,
  says: '',
};
/** So long the key has said “now” by itself before a press on it means that. */
const READ_MS = 400;
export interface OnePress {
  /** One press on the key sends it. */
  readonly goes: boolean;
  /** The switch is on, and this is why the review opens all the same. */
  readonly why: string;
  /** One is on its way, in this market or another, and no key takes another press until it has its answer. */
  readonly sending: boolean;
  go(): void;
}
/** `danger`: the ticket says that this order puts something else in danger, or that nobody can tell. */
export function useOnePress(m: Market, t: Plan, danger: boolean): OnePress {
  const click = useOneClick(),
    { review } = useShell(),
    { sending } = useDeskEvents(),
    on = click.on && m.kind === 'perp',
    setting = t.setting,
    ready = on && !t.issue && !t.next && t.draft && t.preview ? { draft: asMeant(t.draft), preview: t.preview } : null;
  useFeed(t.p.positions);
  const { pos } = t;
  /** With the stop that stands on the trade already, where it would come along. */
  const preview = ready && (JSON.stringify(ready.draft) === JSON.stringify(t.draft) ? ready.preview : t.p.preview(ready.draft));
  const asked = (draft: Draft, seen: Reviewed['preview']): ReviewedFor | null =>
    reviewedFirst({
      draft,
      preview: seen,
      side:
        draft.do === 'close'
          ? pos
            ? pos.side === 'long'
              ? 'sell'
              : 'buy'
            : null
          : 'side' in draft && draft.side === 'long'
            ? 'buy'
            : 'sell',
      quote: t.p.quote(m.id).read(),
      now: Date.now(),
      sets:
        draft.do === 'open' &&
        !pos &&
        (!setting || cmp(setting.leverage, t.lev) !== 0 || (t.mode !== null && setting.marginMode !== t.mode)),
      danger,
    });
  const why = ready && preview ? asked(ready.draft, preview) : null,
    goes = !!ready && why === null;
  /** When the key turned to “now” by itself, by a price or an answer: a press that was on its way then was meant for the review. */
  const turned = useRef(0),
    byHand = JSON.stringify([t.sizeText, t.unit, t.kind, t.side, t.protect, t.lasts, t.lev, t.mode, !!t.selected]),
    last = useRef({ goes: false, byHand });
  useLayoutEffect(() => {
    const was = last.current;
    last.current = { goes, byHand };
    if (goes && !was.goes) turned.current = was.byHand === byHand ? Date.now() : 0;
  }, [goes, byHand]);
  /** The ticket as it stands, for the moment in which the order leaves. Null: it has gone. */
  const stands = useRef<{ key: string } | null>(null);
  useLayoutEffect(() => {
    stands.current = { key: JSON.stringify(t.draft) };
  });
  useLayoutEffect(
    () => () => {
      stands.current = null;
    },
    [],
  );
  return {
    goes,
    why: on && why ? WHY[why] : '',
    sending: !!sending,
    go() {
      const early = Date.now() - turned.current < READ_MS;
      if (!t.draft || !ready || !preview || early || !click.now() || asked(ready.draft, preview) !== null) return t.submit();
      const key = JSON.stringify(t.draft),
        { size } = preview;
      review(t.draft, undefined, (read) => {
        if (!stands.current)
          return { words: `${called(m.id)}: your order was not sent, because you left its ticket while it was being checked.` };
        if (stands.current.key !== key)
          return { words: 'Not sent: the ticket changed while your order was being checked. Press again to send it.' };
        // Exactly what stood on the key, and nothing that only the review says.
        const same = read.preview.size === size && !read.changed?.length && asked(read.draft, read.preview) === null;
        return same && click.now() ? null : 'review';
      });
    },
  };
}
