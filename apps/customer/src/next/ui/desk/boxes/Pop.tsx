import { useId, useRef, useState, type ReactNode, type ButtonHTMLAttributes } from 'react';
import { walk } from '../look/walk';
import { boxOf, roomOf } from '../../../base/size';
/** A small window of dark glass under its button. What stands in it exists only while it is open. */
export function Pop({
  face,
  label,
  children,
  kind = '',
  ...rest
}: { face: ReactNode; label: string; kind?: string; children: (close: () => void) => ReactNode } & Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'children'
> & { [k: `data-${string}`]: string | undefined }) {
  const id = useId(),
    panel = useRef<HTMLDivElement>(null),
    button = useRef<HTMLButtonElement>(null),
    [open, set] = useState(false);
  function stand() {
    const el = panel.current!,
      r = boxOf(button.current!),
      room = roomOf(el.ownerDocument.defaultView!),
      { offsetWidth: w, offsetHeight: h } = el;
    el.style.left = Math.max(4, Math.min(r.left, room.w - w - 4)) + 'px';
    el.style.top =
      (r.bottom + 4 + h > room.h && r.top > h + 8 ? r.top - h - 4 : Math.max(4, Math.min(r.bottom + 4, room.h - h - 4))) + 'px';
  }
  return (
    <>
      <button
        type="button"
        {...rest}
        ref={button}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        popoverTarget={id}
      >
        {face}
      </button>
      <div
        popover="auto"
        role="dialog"
        aria-label={label}
        className={'floating deskPop ' + kind}
        ref={panel}
        id={id}
        onKeyDown={(e) => walk(e, panel.current!)}
        onPointerDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onToggle={(e) => {
          const on = e.newState === 'open';
          set(on);
          if (on)
            requestAnimationFrame(() => {
              stand();
              panel.current?.querySelector<HTMLElement>('[data-start]')?.focus();
            });
        }}
      >
        {open && children(() => panel.current?.hidePopover())}
      </div>
    </>
  );
}
