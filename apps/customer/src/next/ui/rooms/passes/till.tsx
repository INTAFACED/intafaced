/** A pass held up to the till: nothing but its code, as large as the screen lets it be, and the screen stays on. */
import { useLayoutEffect, useRef, type JSX } from 'react';
import type { Pass } from '../../../plug/rooms/passes.ts';
import { cash } from '../../columns/figure.ts';
import { useScreen } from '../screen-on.ts';
import { TestMoney } from '../test-money.tsx';
import { Barcode, inFours } from './barcode.tsx';

export function AtTill({ pass, code, close }: { pass: Pass; code: string; close(): void }): JSX.Element {
  const ref = useRef<HTMLDialogElement>(null);
  useScreen(true);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="rm ps-till"
      aria-label={`${pass.shop} pass`}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClose={close}
    >
      <header>
        <b>{pass.shop}</b>
        <span>{cash(pass.left)} left</span>
        <button type="button" onClick={close}>
          Close
        </button>
      </header>
      <Barcode code={code} turns />
      <footer>
        <strong>{inFours(code)}</strong>
        <p>Turn the brightness up if the till can’t read it.</p>
        <TestMoney />
      </footer>
    </dialog>
  );
}
