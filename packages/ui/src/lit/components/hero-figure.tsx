import { HIDDEN_MASK } from '../../contracts.js';
import { clsx } from 'clsx';
import { Figure, type FigurePart } from './index.js';

export type HeroFigureProps = {
  parts: readonly FigurePart[] | null;
  hidden?: boolean;
  hiddenLabel: string;
  unknownLabel: string;
  test?: boolean;
  stale?: string;
  className?: string;
  'data-testid'?: string;
};

export function HeroFigure({ parts, hidden, hiddenLabel, unknownLabel, test, stale, className, 'data-testid': testId }: HeroFigureProps) {
  if (hidden || parts === null)
    return (
      <span
        className={clsx('lit-figure', 'lit-hero', className)}
        data-slot="hero-figure"
        data-size="hero"
        data-hidden={hidden || undefined}
        data-unknown={!hidden || undefined}
        data-testid={testId}
        role="img"
        aria-label={hidden ? hiddenLabel : unknownLabel}
      >
        <span aria-hidden="true">{hidden ? HIDDEN_MASK : '—'}</span>
      </span>
    );
  return (
    <span className={clsx('lit-hero', className)} data-slot="hero-figure" data-testid={testId}>
      <Figure parts={parts} size="hero" test={test} stale={stale} />
    </span>
  );
}
