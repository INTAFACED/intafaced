import type { ReactNode } from 'react';
import { ChipGroup, Fail, Key, Note } from '@intafaced/ui/app';
import type { RefusalCopy } from '../../../../data/types';
import { stamp } from '../../../../shared/time';
import type { Preferences } from '../../../../shared/preferences';
import { moneyCopy } from '../copy';
import { num } from '../deps';

export const MASK = '••••';

export function trendOf(value: string | null): string {
  if (value === null) return '';
  if (value.startsWith('-') || value.startsWith('−')) return ' app-down';
  return /[1-9]/.test(value) ? ' app-gain' : '';
}

export function changeWord(ratio: string): string {
  const trend = trendOf(ratio);
  const share = num.share(ratio.replace(/^[-−]/, ''));
  return trend === '' ? share : `${trend === ' app-gain' ? '▲' : '▼'} ${share}`;
}

export const dayText = (iso: string, zone: Preferences['timeZone']): string => stamp(iso, zone).split(',')[0] ?? '';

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
  names,
  onChoose,
  spread = false,
  scroll = false,
}: {
  label: string;
  options: readonly T[];
  value: T | null;
  words: (option: T) => string;
  names?: (option: T) => string;
  onChoose: (option: T) => void;
  spread?: boolean;
  scroll?: boolean;
}) {
  return (
    <ChipGroup
      label={label}
      options={options.map((option) => ({ id: option, label: words(option), name: names?.(option) }))}
      chosen={value}
      onChoose={onChoose}
      spread={spread}
      scroll={scroll}
    />
  );
}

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

export function TableBox({ children }: { children: ReactNode }) {
  return <div className="app-pnl-scroll">{children}</div>;
}

export function ErrorNote({ title, sub, onRetry, retryLabel }: { title: string; sub?: string; onRetry: () => void; retryLabel: string }) {
  return (
    <div data-testid="money-state" data-kind="error" data-refusal="unreachable">
      <Fail
        name={title}
        sub={sub}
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
