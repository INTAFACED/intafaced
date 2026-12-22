import { ReadingTemplate } from '@intafaced/ui/lit/templates';
import { type JSX } from 'react';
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

export function writtenPage(id: PageSectionId): ((props: { title: string }) => JSX.Element) | null {
  return isDevelopersPart(id) ? null : PAGES[id];
}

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
    <div data-testid={`developers-${id}`}>
      <ReadingTemplate
        title={title}
        description={`${t('sectionFor')} ${t(`audience_${audience}` as const)}`}
        state={{ kind: 'ready' }}
        body={
          <section className="lt-stack" role="status" data-waits-for={section.waitsFor}>
            {'notInBeta' in section || (section.published && betaDropsLink(section.published.href)) ? (
              <p>{t('notInBetaBody')}</p>
            ) : section.published ? (
              <a className="lt-button lt-button-primary" href={section.published.href}>
                {t('sectionOpenPublished')} <span className="lt-arrow lt-arrow-out" aria-hidden="true" />
              </a>
            ) : (
              <p>{section.waitsFor ? t('waitsForBody', { blocker: t(blockerKey(section.id)) }) : t('unpublished')}</p>
            )}
          </section>
        }
        footer={<BackLink label={t('back')} />}
      />
    </div>
  );
}

export function UnknownSection() {
  const { t } = developersCopy.useCopy();
  return (
    <ReadingTemplate
      title={t('unknownTitle')}
      state={{ kind: 'ready' }}
      body={<p role="status">{t('unknownBody')}</p>}
      footer={<BackLink label={t('back')} />}
    />
  );
}
