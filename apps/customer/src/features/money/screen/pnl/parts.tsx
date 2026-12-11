import { Button } from '@intafaced/ui/lit';
import type { RefusalCopy } from '../../../../data/types';
import { moneyCopy } from '../copy';

const MASK = '••••';

export function Amount({ value, hidden }: { value: string; hidden: boolean }) {
  const { t } = moneyCopy.useCopy();
  return hidden ? (
    <span data-hidden="true" aria-label={t('Hidden figure')}>
      {MASK}
    </span>
  ) : (
    <bdi dir="ltr">{value}</bdi>
  );
}

export function Pressed<T extends string>({
  label,
  options,
  value,
  words,
  onChoose,
}: {
  label: string;
  options: readonly T[];
  value: T | null;
  words: (option: T) => string;
  onChoose: (option: T) => void;
}) {
  return (
    <div className="lt-actions" role="group" aria-label={label}>
      {options.map((option) => (
        <Button key={option} tone="secondary" aria-pressed={value === option} onClick={() => onChoose(option)}>
          {words(option)}
        </Button>
      ))}
    </div>
  );
}

export function ErrorNote({ title, onRetry, retryLabel }: { title: string; onRetry: () => void; retryLabel: string }) {
  return (
    <div data-testid="money-state" data-kind="error" className="lt-refusal" data-refusal="unreachable" role="alert">
      <p className="lt-refusal-title">{title}</p>
      <Button tone="secondary" onClick={onRetry}>
        {retryLabel}
      </Button>
    </div>
  );
}

export function RefusedNote({ words }: { words: Pick<RefusalCopy, 'title' | 'body' | 'action' | 'reference'> }) {
  return (
    <div data-testid="money-state" data-kind="refused" className="lt-refusal" data-refusal="refused">
      <p className="lt-refusal-title">{words.title}</p>
      <p className="lt-refusal-body">{words.body}</p>
      {words.action ? (
        <a className="lt-link" href={words.action.href}>
          {words.action.label}
        </a>
      ) : null}
      {words.reference ? <p className="lt-ref">{words.reference}</p> : null}
    </div>
  );
}

export function EmptyNote({ title, body, action }: { title: string; body?: string; action?: { label: string; href: string } }) {
  return (
    <div data-testid="money-state" data-kind="empty" className="lt-empty">
      <h3 className="lt-empty-title">{title}</h3>
      {body ? <p className="lt-empty-body">{body}</p> : null}
      {action ? (
        <a className="lt-button lt-button-primary" href={action.href}>
          {action.label}
        </a>
      ) : null}
    </div>
  );
}
