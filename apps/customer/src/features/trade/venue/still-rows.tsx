import { useRef, useState, type FocusEvent, type MouseEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { Tooltip, TooltipContent } from '@intafaced/ui/lit';
import { useInterval, useTimeout } from '../../../shared/outside';
import { venueCopy } from './venue-copy';
import './still-rows.css';

/** A place in a list belongs to the row that stood there for this long after the list moved: it takes a person as long to see it. */
const SETTLES_MS = 1_200;
/** How often it looks where the rows stand: a list can be moved by something outside it, without any event. */
const LOOK_MS = 250;
/** Long enough to read why a press did nothing. */
const SAID_MS = 4_000;
/** The line that says a list is empty is no row: whoever presses where it stood aims at what came. */
const ROWS = 'tbody > tr:not([data-empty]), ul > li';
const KEYS = 'button, label, [role="checkbox"]';
/** A tick sends nothing and is seen at once, so it needs no guard against a list that moved. */
const TICK = 'label, [role="checkbox"]';
const WINDOW = 'dialog, [role$="dialog"]';

/** Where the rows stood on the screen, up to the last moment that was seen. */
interface Sight {
  readonly rows: readonly { readonly row: Element; readonly top: number; readonly bottom: number }[];
  readonly scrolled: number;
  until: number;
}

/**
 * The row of this list that something stands in. A row can hold a list of its own, such as an order's fills, and a window is drawn inside
 * the row it was opened from: their lines are no rows here, so they may come and go without the list having moved.
 */
function rowOver(list: Element | null, on: Element): Element | null {
  if (!list || on.closest(WINDOW)) return null;
  let row: Element | null = null;
  for (let up = on.closest(ROWS); up && list.contains(up); up = up.parentElement?.closest(ROWS) ?? null) row = up;
  return row;
}

function sightOf(list: Element): Sight {
  const rows = [...list.querySelectorAll(ROWS)].filter((row) => rowOver(list, row) === row);
  let scrolled = 0;
  for (let up = rows[0]?.parentElement; up; up = up.parentElement) scrolled += up.scrollTop;
  return {
    rows: rows.map((row) => {
      const { top, bottom } = row.getBoundingClientRect();
      return { row, top, bottom };
    }),
    scrolled,
    until: performance.now(),
  };
}

const near = (one: number, other: number) => Math.abs(one - other) < 2;

/** The same rows in the same place of the list. A person who only scrolls it changes nothing here. */
const sameList = (one: Sight, other: Sight) =>
  one.rows.length === other.rows.length &&
  one.rows.every(({ row, top, bottom }, i) => {
    const now = other.rows[i]!;
    return now.row === row && near(top + one.scrolled, now.top + other.scrolled) && near(bottom - top, now.bottom - now.top);
  });

/** What was held in place, and by what. `order`: only the order of the rows is, and a row that goes leaves at once. */
type By = 'pointer' | 'focus' | 'order';
interface Held {
  readonly by: By;
  readonly order: string;
  readonly keys: readonly string[];
}

/**
 * A list whose rows have keys that send without a review. It stands still while a person is on it: a row that goes stays where it was,
 * without its figures and with keys that do nothing, new rows come last, and nothing takes another place, until the pointer or the
 * keyboard leaves. That can't be done for a finger, which is nowhere until it presses, or for something above the list that grows. So a
 * press where another row stood a moment ago does nothing either. Both say so beside the key.
 *
 * `order` is what the person chose to see, and how. When they change it the list follows at once.
 */
export function useStillRows<Row>(
  at: RefObject<HTMLElement | null>,
  rows: readonly Row[],
  keyOf: (row: Row) => string,
  { order = '', pinned = false }: { order?: string; pinned?: boolean } = {},
) {
  const { t } = venueCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  const [held, setHeld] = useState<Held | null>(null);
  const seen = useRef(new Map<string, Row>());
  const now = new Map(rows.map((row) => [keyOf(row), row]));
  const keys = [...now.keys()];
  if (pinned && held === null) setHeld({ by: 'order', order, keys });
  const mine = held && (pinned || held.order === order) ? held : null;
  const still = mine !== null && mine.by !== 'order' && !pinned && rows.length > 0;
  const drawn = mine ? [...mine.keys.filter((key) => still || now.has(key)), ...keys.filter((key) => !mine.keys.includes(key))] : keys;
  if (mine && drawn.join('\n') !== mine.keys.join('\n')) setHeld({ ...mine, keys: drawn });
  if (!still) seen.current.clear();
  for (const [key, row] of now) seen.current.set(key, row);

  const hold = (by: By | null) => {
    if (pinned) return;
    if (by === null) setHeld(null);
    else if (held?.order !== order) setHeld({ by, order, keys });
    else if (held.by !== by) setHeld({ ...held, by });
  };
  /** Whoever is in a review is not on the list, and its keys are never refused here. */
  const rowOf = (target: EventTarget | null) => (target instanceof Element ? rowOver(at.current, target) : null);
  const byFocus = (on: Element | null): By | null => (!rowOf(on) ? null : on!.matches(':focus-visible') ? 'focus' : 'order');

  /** A finger always says when it lifts, and while it presses a browser needn't call that hovering. */
  const finger = useRef(false);
  const sights = useRef<Sight[]>([]);
  const lastOrder = useRef(order);
  const look = () => {
    if (!at.current) return;
    const sight = sightOf(at.current);
    if (lastOrder.current !== order) sights.current = [];
    lastOrder.current = order;
    const last = sights.current.at(-1);
    if (last && last.scrolled === sight.scrolled && sameList(last, sight)) last.until = sight.until;
    else sights.current = [...sights.current.filter((one) => sight.until - one.until < SETTLES_MS), sight];
    // What was under the pointer or had the focus can go without a word to its list.
    const left =
      held?.by === 'pointer' ? !finger.current && !at.current.matches(':hover') : held?.by === 'focus' && !rowOf(document.activeElement);
    if (left) hold(byFocus(document.activeElement));
  };
  useInterval(look, LOOK_MS);
  const stoodThere = (row: Element, y: number) => {
    look();
    const sight = sights.current.at(-1);
    return (
      sight !== undefined &&
      sights.current.some(
        (one) =>
          sight.until - one.until < SETTLES_MS &&
          !sameList(one, sight) &&
          one.rows.some((other) => other.row !== row && other.top <= y && y < other.bottom),
      )
    );
  };

  const [said, setSaid] = useState<{ key: Element; words: string } | null>(null);
  useTimeout(() => setSaid(null), said && SAID_MS, said);
  const refused = useRef(false);
  /** The key and its row, when a press on it is one that would do something. */
  const keyAt = (target: EventTarget | null) => {
    const key = target instanceof Element ? target.closest(KEYS) : null;
    const row = key && rowOf(key);
    return row ? { key: key!, row } : null;
  };
  const refuse = (key: Element, words: string) => {
    refused.current = true;
    setSaid({ key, words });
  };

  return {
    rows: drawn.map((key) => now.get(key) ?? seen.current.get(key)!),
    isGone: (row: Row) => !now.has(keyOf(row)),
    list: {
      'data-still': still || undefined,
      onPointerOver: (event: PointerEvent) => {
        finger.current = event.pointerType === 'touch';
        hold(rowOf(event.target) ? 'pointer' : null);
      },
      onPointerLeave: () => hold(byFocus(document.activeElement)),
      onFocus: (event: FocusEvent) => {
        if (held?.by !== 'pointer') hold(byFocus(event.target));
      },
      onBlur: (event: FocusEvent<HTMLElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget) && !event.currentTarget.matches(':hover')) hold(null);
      },
      onPointerDownCapture: (event: PointerEvent) => {
        refused.current = false;
        setSaid(null);
        const on = keyAt(event.target);
        if (!on) return;
        if (on.row.hasAttribute('data-gone')) refuse(on.key, t('Row gone press'));
        else if (!on.key.matches(TICK) && stoodThere(on.row, event.clientY)) refuse(on.key, t('List moved'));
        if (refused.current) event.stopPropagation();
      },
      onMouseDownCapture: (event: MouseEvent) => {
        if (refused.current) event.preventDefault();
      },
      onClickCapture: (event: MouseEvent) => {
        const on = keyAt(event.target);
        const byKey = event.detail === 0;
        if (byKey && on?.row.hasAttribute('data-gone')) refuse(on.key, t('Row gone press'));
        else if (byKey || !on || !refused.current) return;
        event.preventDefault();
        event.stopPropagation();
      },
    },
    says: (
      <Tooltip open={said !== null} disableHoverablePopup>
        {said ? (
          <TooltipContent
            anchor={said.key}
            role="status"
            className="xd-hold-tip"
            side={desktop ? 'inline-start' : 'top'}
            data-testid="list-press-refused"
          >
            {said.words}
          </TooltipContent>
        ) : null}
      </Tooltip>
    ) satisfies ReactNode,
  };
}

/** What stands beside the name in a row that went while a person was on its list. */
export function RowGone() {
  const { t } = venueCopy.useCopy();
  return (
    <small className="pd-row-gone" role="status">
      {t('Row gone')}
    </small>
  );
}
