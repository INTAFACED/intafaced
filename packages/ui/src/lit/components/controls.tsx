import * as React from 'react';
import { Menu as MenuPrimitive } from '@base-ui/react/menu';
import { asOfIso, formatAsOf, freshnessOf, type AsOf, type Freshness } from '../../components/freshness.js';
import { useFreshnessClock } from '../../components/use-freshness-clock.js';
import { Button } from './index.js';
import { usePortalContainer } from '../../components/portal-container.js';

export interface MenuItemSpec {
  key: string;
  label: React.ReactNode;
  name?: string;
  disabled?: boolean;
  onSelect: (checked?: boolean) => void;
  testId?: string;
  icon?: React.ReactNode;
  hint?: React.ReactNode;
  checked?: boolean;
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
        <span className="lit-switch lt-menu-switch" role="switch" aria-checked={item.checked} aria-hidden="true" data-on={item.checked}>
          {knob ? <span className={knob} /> : null}
        </span>
      ) : null}
    </>
  );
}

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
  triggerLabel?: string;
  items: readonly MenuItemSpec[];
  align?: 'start' | 'center' | 'end';
  note?: React.ReactNode;
  active?: boolean;
  size?: 'sm' | 'md';
  tone?: 'secondary' | 'quiet' | 'bare';
  className?: string;
  container?: React.RefObject<HTMLElement | null>;
  testId?: string;
  look?: { list: string; item: string; knob?: string };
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

export interface MenuGroupSpec {
  key: string;
  title: React.ReactNode;
  items: readonly MenuItemSpec[];
}

const MenuGroup = ({ title, items }: Pick<MenuGroupSpec, 'title' | 'items'>) => (
  <MenuPrimitive.Group>
    <MenuPrimitive.GroupLabel className="lt-menu-title">{title}</MenuPrimitive.GroupLabel>
    {items.map((item) => (
      <MenuPrimitive.Item
        key={item.key}
        className="lt-menu-item"
        aria-label={item.name}
        disabled={item.disabled}
        onClick={() => item.onSelect()}
        data-testid={item.testId}
      >
        {itemBody(item)}
      </MenuPrimitive.Item>
    ))}
  </MenuPrimitive.Group>
);

export function MenuAt({
  anchor,
  label,
  groups,
  heading,
  foot,
  place,
  className,
  testId,
  finalFocus,
  onClose,
}: {
  anchor: MenuPrimitive.Positioner.Props['anchor'];
  label: string;
  groups: readonly MenuGroupSpec[];
  heading?: React.ReactNode;
  foot?: MenuGroupSpec | null;
  place?: Pick<MenuPrimitive.Positioner.Props, 'sideOffset' | 'alignOffset' | 'collisionBoundary' | 'collisionPadding'>;
  className?: string;
  testId?: string;
  finalFocus?: MenuPrimitive.Popup.Props['finalFocus'];
  onClose: () => void;
}) {
  const container = usePortalContainer();
  const rows = groups.map(({ key, title, items }) => <MenuGroup key={key} title={title} items={items} />);
  return (
    <MenuPrimitive.Root open modal={false} onOpenChange={(open) => (open ? undefined : onClose())}>
      <MenuPrimitive.Portal container={container}>
        <MenuPrimitive.Positioner anchor={anchor} side="bottom" align="start" sideOffset={4} {...place} className="lt-menu-layer">
          <MenuPrimitive.Popup
            className={className ? `lt-menu ${className}` : 'lt-menu'}
            aria-label={label}
            data-testid={testId}
            finalFocus={finalFocus}
          >
            {heading === undefined ? (
              rows
            ) : (
              <>
                <p className="lt-menu-heading">{heading}</p>
                {rows.length > 0 ? <div className="lt-menu-rows">{rows}</div> : null}
                {foot ? (
                  <div className="lt-menu-foot">
                    <MenuGroup title={foot.title} items={foot.items} />
                  </div>
                ) : null}
              </>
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
  value: string | null;
  money?: boolean;
  hint?: string;
  asOf?: AsOf;
  now?: number;
  staleAfterMs?: number | null;
  refused?: boolean;
  labelBelow?: boolean;
}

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
