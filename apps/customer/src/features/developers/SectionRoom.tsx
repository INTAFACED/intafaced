import { type JSX } from 'react';
import { Column, Key, PageHead, Panel, PFoot, ToolsPage } from '@intafaced/ui/app';
import '@intafaced/ui/app/parts-wayin.css';
import { AppScope } from '../../shared/app-system';
import { betaDropsLink } from '../../app/beta-links';
import { developersCopy } from './developers-copy';
import { BackLink } from './DocPage';
import {
  AuthenticationPage,
  ConnectivityPage,
  DataTermsPage,
  OpenApiPage,
  QuickstartPage,
  ReferencePage,
  RestPage,
  WebSocketPage,
} from './DocsPages';
import { sectionById, type Audience, type PageSectionId } from './developers-model';
import { DevelopersHome, isDevelopersPart, type DevelopersPart } from './DevelopersHome';
import { ServiceStatusPart } from './ServiceStatusPart';
import { ErrorsPage } from './errors/TradeErrorsCatalogue';
import { RateLimitsPage } from './rate-limits/RateLimitsPage';
import { ExplorerPage } from './explorer/ExplorerPage';
import { BotPolicyPage } from './trading/BotPolicyPage';
import { OrderTypesPage } from './trading/OrderTypesPage';
import { QuantApiPage } from './quant/QuantApiPage';
import { DeveloperSupportPage } from './support/DeveloperSupportPage';
import { blockerKey, sectionKey } from './section-words';

const PAGES: Record<Exclude<PageSectionId, DevelopersPart>, (props: { title: string }) => JSX.Element> = {
  rest: RestPage,
  reference: ReferencePage,
  'data-terms': DataTermsPage,
  connectivity: ConnectivityPage,
  quickstart: QuickstartPage,
  openapi: OpenApiPage,
  status: () => <ServiceStatusPart />,
  authentication: AuthenticationPage,
  errors: ErrorsPage,
  'rate-limits': RateLimitsPage,
  explorer: ExplorerPage,
  'order-types': OrderTypesPage,
  'bot-policy': BotPolicyPage,
  quant: QuantApiPage,
  websocket: WebSocketPage,
  support: DeveloperSupportPage,
};

export function SectionPage({ id }: { id: string }) {
  const { t } = developersCopy.useCopy();
  const section = sectionById(id)!;
  const title = t(sectionKey(id));
  if (section.page) {
    if (isDevelopersPart(section.id)) return <DevelopersHome at={section.id} />;
    const Written = PAGES[section.id];
    return <Written title={title} />;
  }
  const audience: Audience = section.audience;
  return (
    <AppScope label={title}>
      <div data-testid={`developers-${id}`} data-room="developers">
        <ToolsPage label={title}>
          <PageHead title={title} words={`${t('sectionFor')} ${t(`audience_${audience}` as const)}`} />
          <Column span={12}>
            <Panel>
              <article className="app-article" data-reading-rail="760">
                <section className="app-stack app-stack--col" role="status" data-waits-for={section.waitsFor}>
                  {section.published && betaDropsLink(section.published.href) ? (
                    <p>{t('notInBetaBody')}</p>
                  ) : section.published ? (
                    <Key variant="lime" href={section.published.href}>
                      {t('sectionOpenPublished')}
                    </Key>
                  ) : (
                    <p>{section.waitsFor ? t('waitsForBody', { blocker: t(blockerKey(section.id)) }) : t('unpublished')}</p>
                  )}
                </section>
              </article>
              <PFoot>
                <BackLink label={t('back')} />
              </PFoot>
            </Panel>
          </Column>
        </ToolsPage>
      </div>
    </AppScope>
  );
}

export function UnknownSection() {
  const { t } = developersCopy.useCopy();
  return (
    <AppScope label={t('unknownTitle')}>
      <div data-room="developers">
        <ToolsPage label={t('unknownTitle')}>
          <PageHead title={t('unknownTitle')} />
          <Column span={12}>
            <Panel>
              <article className="app-article" data-reading-rail="760">
                <p role="status">{t('unknownBody')}</p>
              </article>
              <PFoot>
                <BackLink label={t('back')} />
              </PFoot>
            </Panel>
          </Column>
        </ToolsPage>
      </div>
    </AppScope>
  );
}
