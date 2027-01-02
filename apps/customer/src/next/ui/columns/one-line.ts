/**
 * Home & Phone integration for ONE LINE (`plug.lines`): reads the single winning line behind the off-by-default
 * `one-line` switch, translates its button press into the existing Home/Phone navigation and confirmation pages,
 * and says when somebody put off the one about an unprotected trade.
 */
import { useCallback, useReducer, useRef } from 'react';
import { isDraft, isMoneyMove, isOpen, urgencyOf } from '../../base/one-line.ts';
import type { Visit } from '../../base/house.ts';
import { canOfferFix, coverOf, currentPosition } from '../../base/cover.ts';
import { still } from '../../base/still.ts';
import { stopAction } from '../../base/stop-words.ts';
import { tellHere } from '../../base/tell-here.ts';
import { useLive } from '../../base/use-live.ts';
import type { Live, Plug } from '../../plug.ts';
import type { Line, Soon } from '../../plug/lines.ts';
import type { Walk } from '../../plug/waits.ts';
import { aheadOf, aloneBut, aloneTitle, staysWords, useAlone, useAsked, useSafeNote, useUnconfirmed } from './alone.ts';
import { useKnown } from './kit.tsx';
import { useWhy } from './state.tsx';
import { baseOf, coinOf, idOf, leadsTo, type Page } from './trail.ts';

const NO_LINE: Live<Line | null> = still<Line | null>({ is: 'known', value: null, at: 0 });

/** Single winning line for Home or Phone, or `null` when calm, watching, or switched off. */
export function useHomeOneLine(plug: Plug): Line | null {
  const active = Boolean(plug.lines?.on && plug.mode !== 'watching');
  const state = useLive(active && plug.lines ? plug.lines.now : NO_LINE);
  if (!active) return null;
  return 'value' in state ? state.value : null;
}

const NOTHING_FOLLOWS: Live<Soon> = still<Soon>({ is: 'known', value: 'no', at: 0 });
const NEVER_HERE: Live<boolean> = still<boolean>({ is: 'loading' });

/**
 * The sentence comes a moment after the rest of Home, and what stands under it may not move then: a finger is on its way to it. So its place is kept
 * free, as high as the sentence, until there is one. `room`: keep it now. Somebody for whom there was nothing to say at the last visit has no room there,
 * and once it is kept it stays for as long as they look, though nothing comes: then the next visit has none. `quiet`: there was nothing to say last time,
 * and nobody knows yet what there is now. Safe money that is short, or that can't be read, has the card also where nothing was said last time.
 * `card`: something stands in this place while it is read, so that a first visit keeps it, too. `letGo`: nobody looks at it now, so it may go when nothing came.
 */
export function useLineRoom(
  plug: Plug,
  line: Line | null,
  { on, card = false }: { on: boolean; card?: boolean },
): { readonly room: boolean; readonly quiet: boolean; letGo(): void } {
  const follows = useLive(plug.lines?.soon ?? NOTHING_FOLLOWS),
    soon = 'value' in follows ? follows.value : 'maybe',
    said = useLive(plug.seen?.said ?? NEVER_HERE),
    safe = useSafeNote(plug),
    last = useRef<boolean | null>(null),
    kept = useRef(false),
    [, again] = useReducer((n: number) => n + 1, 0),
    letGo = useCallback(() => {
      kept.current = false;
      again();
    }, []);
  // `old` is the last visit's. What this one finds out is for the next.
  if (said.is === 'old') last.current ??= said.value;
  if (!on || line) kept.current = false;
  else if (
    (!safe.clear && (!safe.reading || last.current)) ||
    (last.current !== false && (soon === 'comes' || (soon === 'maybe' && (last.current ?? card))))
  )
    kept.current = true;
  return { room: kept.current, quiet: last.current === false && soon === 'maybe', letGo };
}

/** The press that gives a trade its missing stop. */
export interface SetStop {
  readonly act: string;
  readonly page: Page;
}
/**
 * The stop that is missing when they leave, one press away: it opens the stop of that trade with the price the check found, and nothing is set before they
 * say yes there. Beside several such trades it says whose it is. Null where the verdict speaks of something else, or the trade's stops aren't read.
 */
export function stopToSet(plug: Plug, walk: Walk | null): SetStop | null {
  const fix = walk && walk.is !== 'go' && plug.mode !== 'watching' ? walk.fix : null,
    open = plug.positions.read();
  if (fix?.do !== 'protect' || !canOfferFix(open, fix)) return null;
  const trade = currentPosition(open, fix.market);
  if (!trade || coverOf(trade).is !== 'none') return null;
  const { page } = leadsTo(plug, fix.market, fix);
  if (page.k !== 'exit') return null;
  const several = (walk?.bare?.length ?? 0) > 1;
  return { act: stopAction(false, trade.side) + (several ? ` for ${baseOf(plug, fix.market)}` : ''), page };
}

/**
 * What the card in that place says as long as there is no sentence: first that it is being read, and where none comes, for the rest of this visit, that
 * nothing needs them. `calm`: that is so. A trade without its whole protection is never called an all-clear, there it only says what stays at the exchange.
 * Nor is an account whose safe money is short, or not read yet. `speaks`: something is said there that they have to read, so a title alone isn't enough. Of a
 * trade without its whole protection the trade's own row says it. `press`: the stop that trade lacks. The card then says only what that press is about, so
 * that it is as high with it as before; what stays at the exchange is behind its title.
 */
export function useRoomCard(
  plug: Plug,
  { trades, calm }: { trades: boolean; calm: boolean },
): { readonly title: string; readonly words: string; readonly read: boolean; readonly speaks: boolean; readonly press: SetStop | null } {
  const follows = useLive(plug.lines?.soon ?? NOTHING_FOLLOWS),
    unread = useWhy('Your account', plug.positions, plug.holdings, plug.dangers),
    unsure = useUnconfirmed(plug, trades),
    why = unread ?? unsure,
    leaving = useKnown(plug.leaving),
    comes = !('value' in follows) || follows.value !== 'no',
    walk = useAlone(plug, trades && !why && !comes),
    safe = useSafeNote(plug),
    asked = useAsked(plug),
    words = (leaving && staysWords(leaving, walk)) ?? (!calm ? null : pendingNote(!!plug.money, asked));
  if (why || comes || !words)
    return {
      title: 'Account status',
      words: why ?? 'Reading your account…',
      read: false,
      speaks: !!why && !/^(Still r|R)eading /.test(why),
      press: null,
    };
  const press = stopToSet(plug, walk);
  return {
    title: calm || (walk && walk.is !== 'go') ? aloneTitle(trades, walk, safe, asked) : 'Account status',
    words: safe.words + (press ? walk!.line : words + aloneBut(walk) + aheadOf(walk)),
    read: true,
    speaks: (!safe.clear && !safe.reading) || (calm && !!(aloneBut(walk) + aheadOf(walk))),
    press,
  };
}

/** They put this sentence off. A trade without a stop is then what a message may be about, so that is where they are asked for one (`ui/alerts`). */
export const putOff = (line: Line): void => {
  if (urgencyOf(line) === 'unprotected') tellHere.ask('danger');
};

/**
 * Resolve a `LinePress` to a Home/Phone `Page` when it navigates or opens a confirmation sheet.
 * Returns `null` for `dismiss`, `null`, or `day-limit` (which opens the command line or inline rule confirm).
 */
export function pageForLine(plug: Plug, line: Line): Page | null {
  const press = line.press;
  if (!press) return null;
  if (isDraft(press)) {
    if (press.do === 'protect' && press.stop !== 'keep' && press.stop !== 'none' && press.stop !== 'entry') {
      return leadsTo(plug, press.market, press).page;
    }
    return { k: 'sure', draft: press };
  }
  if (isMoneyMove(press)) return { k: 'suremoney', draft: press };
  if (isOpen(press)) {
    switch (press.open) {
      case 'safe-money':
        return { k: 'money' };
      case 'money':
        return press.part === 'add'
          ? { k: 'add' }
          : press.part === 'withdraw'
            ? { k: 'shift', from: 'trading', to: 'wallet' }
            : { k: 'money' };
      case 'desk':
        return coinOf(plug, press.market);
      case 'stop':
        return { k: 'exit', id: idOf(plug, press.market), market: press.market, what: 'stop', ...(press.at ? { at: press.at } : {}) };
      case 'walk':
        return { k: 'leave' };
      // A room of the house and no page of this one: `roomForLine`.
      case 'borrow':
      case 'day-limit':
      case 'dismiss':
        return null;
    }
  }
  return null;
}

/** The room of the house that a press leads to, where it is one. */
export const roomForLine = ({ press }: Line): Visit | null =>
  isOpen(press) && press.open === 'borrow' ? { room: 'more', part: 'borrow' } : null;

export function pendingNote(money: boolean, asked = false): string {
  if (!money) return 'No position needs attention.';
  return asked ? 'Nothing else pending.' : 'Nothing pending.';
}
