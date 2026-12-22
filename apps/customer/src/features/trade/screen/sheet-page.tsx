import type { ReactNode } from 'react';
import { Pane, Workspace } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/ticket.css';

export function TradePageHead({
  testId,
  title,
  words,
  crumbs,
  action,
}: {
  testId: string;
  title: ReactNode;
  words?: ReactNode;
  crumbs?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="app-pagehead app-tradepage__head" data-testid={testId}>
      <h1 className="app-title">{title}</h1>
      {words !== undefined ? <p className="app-label app-t2 app-tradepage__words">{words}</p> : null}
      {crumbs !== undefined || action !== undefined ? (
        <div className="app-label app-tradepage__links">
          {crumbs}
          {action}
        </div>
      ) : null}
    </div>
  );
}

export function DeskPage({
  testId,
  title,
  words,
  crumbs,
  action,
  label,
  formLabel,
  headLabel,
  form,
  aside,
  children,
}: {
  testId: string;
  title: ReactNode;
  words?: ReactNode;
  crumbs?: ReactNode;
  action?: ReactNode;
  label: string;
  formLabel: string;
  headLabel?: string;
  form: ReactNode;
  aside?: ReactNode;
  children?: ReactNode;
}) {
  const own = <div className="tk tk--own">{form}</div>;
  return (
    <Workspace
      scroll
      label={label}
      sideLabel={formLabel}
      side={
        aside ? (
          <div className="tk-side">
            {own}
            {aside}
          </div>
        ) : (
          own
        )
      }
    >
      <Pane
        level={1}
        title={title}
        label={headLabel}
        tools={
          <>
            {crumbs}
            {action}
          </>
        }
        testId={testId}
      >
        {words !== undefined ? <p className="tk-words">{words}</p> : null}
      </Pane>
      {children}
    </Workspace>
  );
}
