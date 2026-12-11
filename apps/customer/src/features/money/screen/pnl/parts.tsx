import type { ReactNode } from 'react';
import { ChipGroup, EmptyPreview, Fail, Key, Note, PnlChart } from '@intafaced/ui/app';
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

/** A choice of a few: the app's chips, the chosen one pressed. */
export function Pressed<T extends string>({
  label,
  options,
  value,
  words,
  onChoose,
  spread = false,
  scroll = false,
}: {
  label: string;
  options: readonly T[];
  value: T | null;
  words: (option: T) => string;
  onChoose: (option: T) => void;
  spread?: boolean;
  scroll?: boolean;
}) {
  return (
    <ChipGroup
      label={label}
      options={options.map((option) => ({ id: option, label: words(option) }))}
      chosen={value}
      onChoose={onChoose}
      spread={spread}
      scroll={scroll}
    />
  );
}

/** One panel of the screen: its name, an optional count and link, then what it holds. */
export function Card({
  label,
  title,
  count,
  action,
  id,
  children,
}: {
  label: string;
  title?: ReactNode;
  count?: ReactNode;
  action?: ReactNode;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section id={id} data-testid="money-card" className="app-panel" aria-label={label}>
      <header data-testid="money-card__head" className="app-panel__head">
        <h2 className="app-head">
          {title ?? label}
          {count !== undefined ? <span className="app-panel__count">{count}</span> : null}
        </h2>
        {action}
      </header>
      {children}
    </section>
  );
}

/** A table inside a panel: it scrolls sideways on a phone, never past the screen. */
export function TableBox({ children }: { children: ReactNode }) {
  return <div className="app-pnl-scroll">{children}</div>;
}

export function ErrorNote({ title, onRetry, retryLabel }: { title: string; onRetry: () => void; retryLabel: string }) {
  return (
    <div data-testid="money-state" data-kind="error" data-refusal="unreachable">
      <Fail
        name={title}
        action={
          <Key variant="line" onClick={onRetry}>
            {retryLabel}
          </Key>
        }
      />
    </div>
  );
}

export function RefusedNote({ words }: { words: Pick<RefusalCopy, 'title' | 'body' | 'action' | 'reference'> }) {
  return (
    <div data-testid="money-state" data-kind="refused" data-refusal="refused">
      <Note
        disc="alert"
        name={words.title}
        sub={
          <>
            {words.body}
            {words.reference ? (
              <>
                {' '}
                <span className="app-mono">{words.reference}</span>
              </>
            ) : null}
          </>
        }
        keys={
          words.action ? (
            <a className="app-link" href={words.action.href}>
              {words.action.label}
            </a>
          ) : undefined
        }
      />
    </div>
  );
}

/** Nothing to measure yet: a quiet zero line under the words, and the one way forward. */
export function EmptyNote({ title, body, action }: { title: string; body?: string; action?: { label: string; href: string } }) {
  return (
    <div data-testid="money-state" data-kind="empty">
      <EmptyPreview
        preview={<PnlChart points={[]} label="" />}
        words={
          <>
            <span className="app-head">{title}</span>
            {body ? (
              <>
                <br />
                <span className="app-label app-t2">{body}</span>
              </>
            ) : null}
          </>
        }
        action={
          action ? (
            <Key variant="lime" href={action.href}>
              {action.label}
            </Key>
          ) : undefined
        }
      />
    </div>
  );
}
