import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Icon } from './art';

/** The browser keeps focus inside the sheet, then gives it back to the button that opened it. */
export function Sheet({ title, close, children }: { title: string; close(): void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const label = useId();
  const here = useRef(true);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    here.current = true;
    dialog.showModal();
    return () => {
      here.current = false;
      dialog.close();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={label}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClose={() => {
        if (!here.current || !ref.current || ref.current.open) return;
        close();
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const box = e.currentTarget.getBoundingClientRect();
        if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) close();
      }}
    >
      <div className="sheet-head">
        <h2 id={label}>{title}</h2>
        <button type="button" onClick={close} aria-label="Close">
          <Icon of="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
