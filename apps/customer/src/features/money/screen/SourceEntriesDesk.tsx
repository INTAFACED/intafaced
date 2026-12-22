import type { ReactNode } from 'react';
import { Pane, PaneTabs, Workspace, useAppProduct, type PaneTab } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/money.css';

export const useDesk = () => useAppProduct() === 'desktop';

export function SourceEntriesDesk<Id extends string>({
  title,
  intro,
  back,
  tabsLabel,
  tabs,
  value,
  children,
}: {
  title: string;
  intro: string;
  back: ReactNode;
  tabsLabel: string;
  tabs: readonly PaneTab<Id>[];
  value: Id;
  children: ReactNode;
}) {
  return (
    <div data-testid="if-money" className="money-entries">
      <Workspace label={title}>
        <Pane title={title} level={1} sub={intro} tools={back} />
        <PaneTabs label={tabsLabel} value={value} tabs={tabs} />
        <div className="money-entries__list">{children}</div>
      </Workspace>
    </div>
  );
}
