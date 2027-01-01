import { useEffect, useEffectEvent, useState } from 'react';
import { createPortal } from 'react-dom';
import { composing } from '../../../base/keys';
import { useStored } from '../core';
import { defaults, keysOf, shortcut } from '../shortcuts';

const OVER = '.summit dialog[open], .summit .workArea[data-shut], .summit :popover-open, .summit [role=menu]';
const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox], [role=listbox]';

/** A window can explain an unhandled trading key. Only the main window owns the action or a hold. */
export function WindowKeys({ win }: { win: Window }) {
  const [enabled] = useStored('keys-enabled', true),
    [saved] = useStored('keys', defaults),
    [notice, show] = useState(0);
  const down = useEffectEvent((e: KeyboardEvent) => {
    if (!enabled || e.defaultPrevented || e.repeat || composing(e) || e.ctrlKey || e.metaKey || e.altKey || e.key === 'Escape') return;
    const chord = shortcut(e);
    if (!chord || !Object.entries(keysOf(saved)).some(([action, key]) => key === chord && action !== 'Settings' && action !== 'Shortcuts'))
      return;
    // A panel moved into this document can still have the opener's Element prototype.
    if ((e.target as Element | null)?.closest?.(FIELD) || win.document.activeElement?.closest(FIELD)) return;
    if (document.querySelector(OVER) || win.document.querySelector(OVER)) return;
    show((n) => n + 1);
  });
  useEffect(() => {
    const press = (e: KeyboardEvent) => down(e);
    win.addEventListener('keydown', press);
    return () => win.removeEventListener('keydown', press);
  }, [win]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => show(0), 5200);
    return () => clearTimeout(timer);
  }, [notice]);
  const host = win.document.querySelector('.summit');
  return (
    host &&
    createPortal(
      <div className="notices" role="status" style={{ pointerEvents: 'none' }}>
        {notice > 0 && enabled && (
          <div className="notice" key={notice}>
            Trading keys work in the main window
          </div>
        )}
      </div>,
      host,
    )
  );
}
