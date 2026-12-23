import { useId, type ReactNode } from 'react';
import { Icon, Key } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/ticket.css';
import { uiCopy } from '../../../../shared/ui-copy';
import { PracticeMark } from '../../../../shared/PracticeMark';

export function TradeDock({
  testId,
  wallet,
  title,
  step,
  busy,
  onClose,
  tabs,
  model,
  foot,
  children,
}: {
  testId: string;
  wallet: string | null;
  title: string;
  step: string;
  busy?: boolean;
  onClose?: () => void;
  tabs?: ReactNode;
  model?: ReactNode;
  foot?: ReactNode;
  children: ReactNode;
}) {
  const { t, languageFor } = uiCopy.useCopy();
  const titleId = useId();
  return (
    <section
      className="tk tk--dock"
      data-testid={testId}
      data-mode="venue"
      data-step={step}
      data-wallet={wallet ?? undefined}
      aria-labelledby={titleId}
      aria-busy={busy || undefined}
    >
      <header className="tk-head">
        <h2 className="app-head" id={titleId}>
          {title}
          <PracticeMark />
        </h2>
        {onClose ? (
          <Key variant="quiet" aria-label={t('closeDialog')} lang={languageFor('closeDialog')} disabled={busy} onClick={onClose}>
            <Icon name="close" small />
          </Key>
        ) : null}
      </header>
      {tabs}
      <div className="tk-scroll">
        <div className="tk-body">{children}</div>
        {model}
      </div>
      {foot}
    </section>
  );
}
