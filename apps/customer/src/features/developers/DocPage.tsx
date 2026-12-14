import type { ReactNode } from 'react';
import { Column, Icon, PageHead, Panel, PFoot, ToolsPage } from '@intafaced/ui/app';
import '@intafaced/ui/app/parts-wayin.css';
import { AppScope } from '../../shared/app-system';
import { docsCopy } from './developers-docs-copy';

export function DocPage({
  id,
  title,
  lead,
  back,
  children,
}: {
  id: string;
  title: string;
  lead: string;
  back?: string;
  children: ReactNode;
}) {
  const { t } = docsCopy.useCopy();
  return (
    <AppScope label={title}>
      <div data-testid={`developers-${id}`} data-room="developers">
        <ToolsPage label={title}>
          <PageHead title={title} words={lead} />
          <Column span={12}>
            <Panel>
              <article className="app-article" data-reading-rail="760">
                <div className="app-stack app-stack--col">{children}</div>
              </article>
              <PFoot>
                <BackLink label={back ?? t('back')} />
              </PFoot>
            </Panel>
          </Column>
        </ToolsPage>
      </div>
    </AppScope>
  );
}

export function BackLink({ label, href = '/developers' }: { label: string; href?: string }) {
  return (
    <a className="app-link" href={href}>
      <Icon name="back" small /> {label}
    </a>
  );
}

export function GoLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="app-link" href={href}>
      {children} <Icon name="chev" small />
    </a>
  );
}
