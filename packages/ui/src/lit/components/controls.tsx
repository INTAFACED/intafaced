/**
 * Volt overlay parts a desk needs: a menu and a headline figure with its freshness (a decimal box and the modal dialog
 * are `DecimalInput` and `Sheet` in `./b2-basics.tsx`; a text field is `Field` and the checkbox `Checkbox`, in
 * `./index.tsx`). Behaviour is the old kit's (Base UI for focus and Escape); the look is only `--lit-*` roles, in
 * `./components.css` (`lt-menu`).
 */
import * as React from 'react';
import { Menu as MenuPrimitive } from '@base-ui/react/menu';
import { asOfIso, formatAsOf, freshnessOf, type AsOf, type Freshness } from '../../components/freshness.js';
import { useFreshnessClock } from '../../components/use-freshness-clock.js';
import { Button } from './index.js';
import { usePortalContainer } from '../../components/portal-container.js';

export interface MenuItemSpec {
  key: string;
  /** Its words; a refused item may add its reason on a second line. */
  label: React.ReactNode;
  disabled?: boolean;
  /** Called when the item is chosen; an on/off item (`checked` set) is passed its new state. */
  onSelect: (checked?: boolean) => void;
  testId?: string;
  /** A small mark before the words. */
  icon?: React.ReactNode;
  /** Quiet words at the item's end (its key). */
  hint?: React.ReactNode;
  /** An on/off item (role menuitemcheckbox) drawn with a switch at its end; the menu stays open when it is flipped. */
  checked?: boolean;
  /** One of a set, of which one is in force (role menuitemradio): whether this is the one. Choosing it closes the menu. */
  chosen?: boolean;
}

function itemBody(item: MenuItemSpec, knob?: string) {
  return (
    <>
      {item.icon ? (
        <span className="lt-menu-icon" aria-hidden="true">
          {item.icon}
        </span>
      ) : null}
      <span className="lt-menu-words">{item.label}</span>
      {item.hint ? <span className="lt-menu-hint">{item.hint}</span> : null}
      {item.checked !== undefined ? (
        // Drawn as the switch it is (role and state, as the redesign's menu draws its own); hidden from assistive
        // technology, which hears the item's own menuitemcheckbox state.
        // A screen's own `knob` class draws the knob as an element of its own, in place of the switch's ::after.
        <span className="lit-switch lt-menu-switch" role="switch" aria-checked={item.checked} aria-hidden="true" data-on={item.checked}>
          {knob ? <span className={knob} /> : null}
        </span>
      ) : null}
    </>
  );
}

/**
 * A button that opens a list of actions (role menu). A `note` says why some are off, above them; `active` marks a
 * trigger whose list holds the choice in force (a desk's More intervals while one of them is shown).
 */
export function Menu({
  label,
  triggerLabel,
  items,
  align = 'end',
  note,
  active = false,
  size = 'md',
  tone = 'secondary',
  className,
  container,
  testId,
  look,
  triggerRef,
}: {
  label: React.ReactNode;
  /** The trigger's spoken name, when it differs from its words. */
  triggerLabel?: string;
  items: readonly MenuItemSpec[];
  align?: 'start' | 'center' | 'end';
  note?: React.ReactNode;
  active?: boolean;
  /** sm: a dense desk control. */
  size?: 'sm' | 'md';
  /** quiet: a bare icon key in a panel's header row. */
  tone?: 'secondary' | 'quiet' | 'bare';
  /** The trigger's own class, for a bare one. */
  className?: string;
  /**
   * Where the list is drawn; absent, the nearest PortalContainer's element, else the page's body. A room that re-values
   * the roles under its root (a palette scope) passes its root, so the list keeps the room's colours.
   */
  container?: React.RefObject<HTMLElement | null>;
  testId?: string;
  /**
   * The classes a screen that takes the owner's redesign draws the list and its items with, in place of the kit's look;
   * `knob`, the class of an on/off item's knob, drawn as its own element.
   */
  look?: { list: string; item: string; knob?: string };
  /** The trigger, for a dialog an item opens to give focus back to once the list is gone. */
  triggerRef?: React.Ref<HTMLButtonElement>;
}) {
  const scoped = usePortalContainer();
  return (
    <MenuPrimitive.Root>
      <MenuPrimitive.Trigger
        render={
          <Button
            tone={tone}
            size={size}
            className={className}
            aria-label={triggerLabel}
            data-testid={testId}
            data-active={active || undefined}
            ref={triggerRef}
          />
        }
      >
        {label}
      </MenuPrimitive.Trigger>
      <MenuPrimitive.Portal container={container ?? scoped}>
        <MenuPrimitive.Positioner side="bottom" sideOffset={8} align={align} className="lt-menu-layer">
          <MenuPrimitive.Popup className={look?.list ?? 'lt-menu'}>
            {note ? (
              <p className="lt-note" role="note">
                {note}
              </p>
            ) : null}
            {items.map((item) =>
              item.checked !== undefined ? (
                <MenuPrimitive.CheckboxItem
                  key={item.key}
                  className="lt-menu-item"
                  disabled={item.disabled}
                  checked={item.checked}
                  onCheckedChange={(next) => item.onSelect(next)}
                  data-testid={item.testId}
                >
                  {itemBody(item, look?.knob)}
                </MenuPrimitive.CheckboxItem>
              ) : (
                <MenuPrimitive.Item
                  key={item.key}
                  className={look?.item ?? 'lt-menu-item'}
                  {...(item.chosen === undefined ? {} : { role: 'menuitemradio', 'aria-checked': item.chosen })}
                  disabled={item.disabled}
                  onClick={() => item.onSelect()}
                  data-testid={item.testId}
                >
                  {item.icon || item.hint ? itemBody(item) : item.label}
                </MenuPrimitive.Item>
              ),
            )}
          </MenuPrimitive.Popup>
        </MenuPrimitive.Positioner>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}

const FRESHNESS: Record<Freshness, { status: 'done' | 'pending' | 'unknown' | 'failed'; word: string }> = {
  live: { status: 'done', word: 'Live' },
  stale: { status: 'pending', word: 'Stale' },
  unknown: { status: 'unknown', word: 'Unknown' },
  refused: { status: 'failed', word: 'Refused' },
};

export interface StatProps {
  label: string;
  /** Pre-formatted text. null = unknown: the dash, spoken "unknown", never 0. */
  value: string | null;
  /**
   * The value is money: marked as a money figure (`data-slot="money"`, which the look gate checks is never drawn on
   * see-through glass) and kept left to right, so "4,100 USDT" never reads "USDT 4,100" on a right-to-left page.
   */
  money?: boolean;
  hint?: string;
  /** With it (or when refused), a freshness chip with the as-of time sits under the value. */
  asOf?: AsOf;
  /** Epoch ms; without it the figure re-checks its own age. */
  now?: number;
  staleAfterMs?: number | null;
  refused?: boolean;
  /** The label under the figure (412 / markets) instead of over it. */
  labelBelow?: boolean;
}

/** One headline figure with its label, its hint and how fresh it is (Live, Stale, Unknown, Refused) in words. */
export function Stat({ label, value, money, hint, asOf, now, staleAfterMs, refused, labelBelow }: StatProps) {
  const id = React.useId();
  const hasFreshness = asOf != null || refused === true;
  const clock = useFreshnessClock({ asOf, now, staleAfterMs, refused, enabled: hasFreshness });
  const freshness = hasFreshness ? freshnessOf({ asOf, now: clock, staleAfterMs, refused }) : undefined;
  const iso = hasFreshness ? asOfIso(asOf) : null;
  const shown = iso ? formatAsOf(asOf, { now: clock }) : null;
  return (
    <div
      role="group"
      aria-labelledby={`${id}-label`}
      aria-describedby={hint ? `${id}-hint` : undefined}
      className="lt-stat"
      data-freshness={freshness}
      data-label-below={labelBelow || undefined}
    >
      <span id={`${id}-label`} className="lt-hint">
        {label}
      </span>
      <span className="lt-figure" data-slot={money ? 'money' : undefined}>
        {value === null ? (
          <>
            <span aria-hidden="true">—</span>
            <span className="lt-sr">unknown</span>
          </>
        ) : money ? (
          <span dir="ltr" data-ltr="">
            {value}
          </span>
        ) : (
          value
        )}
      </span>
      {hint ? (
        <span id={`${id}-hint`} className="lt-hint">
          {hint}
        </span>
      ) : null}
      {freshness ? (
        <span role="status" className="lt-chip" data-status={FRESHNESS[freshness].status} data-freshness={freshness}>
          <span className="lt-chip-mark" aria-hidden="true" />
          <span data-part="word">{FRESHNESS[freshness].word}</span>
          {iso && shown ? (
            <span>
              {' · as of '}
              <time dateTime={iso}>{shown}</time>
            </span>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}
