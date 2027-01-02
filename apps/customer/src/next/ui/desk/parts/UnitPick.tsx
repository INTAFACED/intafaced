import { useEffect, useEffectEvent, useId, useRef, useState, type KeyboardEvent } from 'react';

export type UnitChoice<U extends string> = { unit: U; words: string };

/**
 * What the size is counted in, in one press: press, slide to the unit, let go. A click and then a second one does the same, and so do the
 * arrows with Enter. The list lies over what stands under it, so nothing moves.
 */
export function UnitPick<U extends string>({
  label,
  value,
  choices,
  change,
  anew = false,
}: {
  label: string;
  value: U;
  choices: readonly UnitChoice<U>[];
  /** Only for another unit than the one that stands: the same one keeps the amount that was typed. */
  change: (unit: U) => void;
  /** Nobody chose the unit that stands there yet, so choosing that one counts too. */ anew?: boolean;
}) {
  const id = useId(),
    box = useRef<HTMLSpanElement>(null),
    // The press that opened the list is still down. Only that one chooses where it is let go.
    sliding = useRef(false);
  // The unit under the pointer or the arrows while the list is open.
  const [at, move] = useState<U | null>(null);
  const open = at !== null;
  const optionId = (unit: U) => `${id}-${unit}`;
  function choose(unit: U) {
    const input = box.current?.closest('.field')?.querySelector('input');
    // Focus commits the old value, so do it before clearing. By the next frame someone may be typing a price.
    input?.focus();
    move(null);
    if (anew || unit !== value) change(unit);
    input?.select();
  }
  /** The part of the list at a point. A finger keeps its events on the button it pressed, so the page is asked what lies there. */
  const under = (e: PointerEvent) => {
    const doc = box.current!.ownerDocument,
      el = doc.elementFromPoint?.(e.clientX, e.clientY) ?? e.target,
      // A panel in a window of its own has its own Element.
      hit = el && 'closest' in el && box.current!.contains(el as Element) ? (el as Element) : null,
      unit = hit?.closest<HTMLElement>('[data-unit]')?.dataset.unit;
    return { inside: !!hit, unit: choices.find((c) => c.unit === unit)?.unit };
  };
  const slide = useEffectEvent((e: PointerEvent) => {
    const { unit } = under(e);
    if (unit) move(unit);
  });
  const letGo = useEffectEvent((e: PointerEvent) => {
    // A press on a unit in the open list is a click, and is answered as one: a list that went before it would let it fall on what lies under.
    if (!sliding.current || !e.isPrimary || e.button !== 0) return;
    sliding.current = false;
    const { inside, unit } = under(e);
    if (unit) choose(unit);
    // Back on the button the list stays, for a second click.
    else if (!inside) move(null);
  });
  const away = useEffectEvent((e: PointerEvent) => {
    if (!box.current!.contains(e.target as Node)) move(null);
  });
  const cancel = useEffectEvent(() => move(null));
  useEffect(() => {
    if (!open) return;
    const doc = box.current!.ownerDocument,
      quit = new AbortController(),
      { signal } = quit;
    doc.addEventListener('pointermove', (e) => slide(e), { signal });
    doc.addEventListener('pointerup', (e) => letGo(e), { signal });
    doc.addEventListener('pointerdown', (e) => away(e), { signal });
    doc.addEventListener('pointercancel', () => cancel(), { signal });
    return () => {
      quit.abort();
      sliding.current = false;
    };
  }, [open]);
  function keys(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.key === 'Tab') return;
    const starts = ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key);
    if (!open && !starts) return;
    // While the list is open no key is a shortcut of the desk.
    e.stopPropagation();
    const i = choices.findIndex((c) => c.unit === at),
      last = choices.length - 1;
    if (!open) move(value);
    else if (e.key === 'ArrowDown') move(choices[Math.min(last, i + 1)]!.unit);
    else if (e.key === 'ArrowUp') move(choices[Math.max(0, i - 1)]!.unit);
    else if (e.key === 'Home') move(choices[0]!.unit);
    else if (e.key === 'End') move(choices[last]!.unit);
    else if (e.key === 'Escape') move(null);
    else if (starts) {
      // A key that is still held from opening the list chooses nothing.
      if (!e.repeat) choose(at);
    } else return;
    e.preventDefault();
  }
  return (
    <span ref={box} className="unitPick">
      <button
        type="button"
        role="combobox"
        className="unitNow"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open ? optionId(at) : undefined}
        // As wide as its longest unit, so the amount beside it stays where it is.
        data-widest={choices.map((c) => c.words).join('\n')}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          // Safari gives a pressed button no focus, and the keys need it.
          e.currentTarget.focus();
          sliding.current = !open;
          move(open ? null : value);
        }}
        onClick={(e) => {
          // A press was answered when it went down. This is a screen reader or a script, which has no pointer.
          if (e.detail === 0) move(open ? null : value);
        }}
        onKeyDown={keys}
        onKeyUp={(e) => {
          // Firefox clicks when Space comes up, whatever its way down did.
          if (e.key === ' ') e.preventDefault();
        }}
        onBlur={() => move(null)}
      >
        {choices.find((c) => c.unit === value)?.words}
      </button>
      {open && (
        <div id={id} role="listbox" aria-label={label} className="unitMenu" data-unit-menu>
          {choices.map((c) => (
            <button
              key={c.unit}
              id={optionId(c.unit)}
              type="button"
              role="option"
              tabIndex={-1}
              data-unit={c.unit}
              aria-selected={c.unit === value}
              className={c.unit === at ? 'active' : undefined}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(c.unit)}
            >
              {c.words}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}
