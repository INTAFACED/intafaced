/** A small "?" beside a hard word. It opens the word's page of the manual beside what somebody is doing, on the side they didn't press; pressed again, it closes it. */
import { useSyncExternalStore, type JSX } from 'react';
import { manual } from './manual.ts';
import './manual-mark.css';

/** `what`: the end of "What is …?", for whoever listens to the page. */
export function ManualMark({ page, what }: { page: string; what: string }): JSX.Element {
  const by = `${page} ${what}`,
    open = useSyncExternalStore(
      manual.watch,
      () => manual.read()?.by === by,
      () => false,
    );
  return (
    <button
      type="button"
      className="manualMark"
      aria-label={`What is ${what}?`}
      title={`What is ${what}?`}
      aria-expanded={open}
      // The field they were typing in keeps the keyboard until the page is there, and gets it back after it.
      onPointerDown={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return;
        e.stopPropagation();
        manual.close();
      }}
      onClick={(e) => {
        e.stopPropagation();
        if (open) manual.close();
        else manual.open(page, e.clientX > innerWidth / 2 ? 'left' : 'right', by);
      }}
    />
  );
}
