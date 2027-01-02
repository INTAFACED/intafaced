/** The way from a form to its review. */
import { useEffect, useRef, type JSX } from 'react';
import { useOpen, type Step } from './kit.tsx';
import { Go, useCol } from './pieces.tsx';
import type { Page } from './trail.ts';

/**
 * The way to the review. A review opens only when the person asks for it: Enter, → or a press. What he changes afterwards takes the review away,
 * so that never an older figure stands beside the one he typed. `say` is what the person chose: prices that move by themselves don't take it away.
 */
export function ToReview({
  go,
  say,
  off,
  words = 'Review',
  step,
}: {
  go(): void;
  page: Page | null;
  say: string;
  off: boolean;
  words?: string;
  step?: Step | undefined;
}): JSX.Element {
  const open = useOpen(),
    next = useCol().next,
    beside = next?.k === 'sure' || next?.k === 'suremoney' || next?.k === 'suresell',
    now = useRef({ open, beside }),
    before = useRef(say);
  now.current = { open, beside };
  useEffect(() => {
    if (say === before.current) return;
    before.current = say;
    if (now.current.beside) now.current.open('go', null);
  }, [say]);
  return (
    <Go press={go} off={off} step={step} kind={beside && !off ? 'quiet' : ''}>
      {beside && !off ? 'To the review' : words}
    </Go>
  );
}
