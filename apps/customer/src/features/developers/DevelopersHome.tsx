import { useRef, useState, type FormEvent } from 'react';
import { Column, Key, Panel, PanelLink, PFoot, PLine, Row, Rows, StatusWord, TextField, ToolsPage } from '@intafaced/ui/app';
import { betaDropsLink } from '../../app/beta-links';
import { AppScope } from '../../shared/app-system';
import { useFocusStep } from '../../shared/focus-step';
import { developersCopy } from './developers-copy';
import { createDocsSearch } from './developers-search';
import { AUDIENCES, SECTIONS, type Section } from './developers-model';
import { HostsPart } from './HostsRoom';
import { DataDownloadsPart } from './data-downloads/DataDownloadsRoom';
import { IdempotencyPart } from './idempotency/IdempotencyPart';
import { PermissionsPart } from './DocsPages';
import { ChangelogPart, UpcomingPart } from './ChangelogPages';
import { ErrorsAuthPart } from './ErrorsAuthPart';

const key = (id: string) => id.replace(/-/g, '_');
type PortalCopy = ReturnType<typeof developersCopy.useCopy>['t'];
type SectionKey = Extract<Parameters<PortalCopy>[0], `section_${string}`>;
type BlockerKey = Extract<Parameters<PortalCopy>[0], `blocker_${string}`>;
const sectionKey = (id: string) => `section_${key(id)}` as SectionKey;
const blockerKey = (id: string) => `blocker_${key(id)}` as BlockerKey;

function sectionState(section: Section, t: PortalCopy): string | null {
  if (section.page) return null;
  if (section.published) return t(betaDropsLink(section.published.href) ? 'notInBeta' : 'published');
  return section.waitsFor ? t('waitsFor', { blocker: t(blockerKey(section.id)) }) : t('unpublished');
}

const PARTS = ['hosts', 'downloads', 'permissions', 'idempotency', 'changelog', 'upcoming', 'errors-auth'] as const;
export type DevelopersPart = (typeof PARTS)[number];

export const isDevelopersPart = (id: string | null): id is DevelopersPart => (PARTS as readonly (string | null)[]).includes(id);

export function developersPart(search: string): DevelopersPart | undefined {
  const at = new URLSearchParams(search).get('at');
  return isDevelopersPart(at) ? at : undefined;
}

export function DevelopersHome({ at }: { at?: DevelopersPart } = {}) {
  const { t } = developersCopy.useCopy();
  const part = useRef<HTMLHeadingElement | null>(null);
  useFocusStep([at], () => part.current);
  return (
    <AppScope label={t('title')}>
      <div data-testid="developers-home">
        <ToolsPage label={t('title')}>
          <div className="app-c12 app-pagehead">
            <h1 className="app-title">{t('title')}</h1>
            <span className="app-label app-t2">{t('lead')}</span>
          </div>
          {at ? (
            <Column span={12}>
              <Panel>
                <div className="app-partbody">
                  {at === 'hosts' ? <HostsPart headingRef={part} /> : null}
                  {at === 'downloads' ? <DataDownloadsPart headingRef={part} /> : null}
                  {at === 'permissions' ? <PermissionsPart headingRef={part} /> : null}
                  {at === 'idempotency' ? <IdempotencyPart headingRef={part} /> : null}
                  {at === 'changelog' ? <ChangelogPart headingRef={part} /> : null}
                  {at === 'upcoming' ? <UpcomingPart headingRef={part} /> : null}
                  {at === 'errors-auth' ? <ErrorsAuthPart headingRef={part} /> : null}
                </div>
              </Panel>
            </Column>
          ) : null}
          <Column span={8}>
            <DocsSearch />
            {AUDIENCES.map((audience) => (
              <Panel key={audience} title={t(`audience_${audience}` as const)} headingId={`dev-${audience}`}>
                <PLine>{t(`audience_${audience}_note` as const)}</PLine>
                <p className="app-pline" data-testid="developers-access">
                  {t(`access_${audience}` as const)}
                </p>
                <Rows>
                  {SECTIONS.filter((section) => section.audience === audience).map((section) => {
                    const state = sectionState(section, t);
                    const title = t(sectionKey(section.id));
                    return (
                      <li
                        key={section.id}
                        data-section-state={section.page ? 'page' : section.published ? 'published' : 'waiting'}
                        data-waits-for={section.waitsFor}
                      >
                        <Row
                          size="one"
                          href={`/developers/${section.id}`}
                          label={title}
                          name={title}
                          trailing={state ? <StatusWord tone={section.published ? 'plain' : 'waiting'}>{state}</StatusWord> : undefined}
                          chevron={!state}
                        />
                      </li>
                    );
                  })}
                </Rows>
              </Panel>
            ))}
          </Column>
          <Column span={4}>
            <Panel title={t('accessTitle')} headingId="dev-access">
              <PLine>{t('accessBody')}</PLine>
            </Panel>
            {at === 'hosts' ? null : (
              <Panel title={t('hostsTitle')} headingId="dev-hosts">
                <PLine>{t('hostsLead')}</PLine>
                <PFoot>
                  <PanelLink href="/developers/hosts">{t('hostsOpen')}</PanelLink>
                </PFoot>
              </Panel>
            )}
            {at === 'downloads' ? null : (
              <Panel title={t('downloadsTitle')} headingId="dev-downloads">
                <PLine>{t('downloadsBody')}</PLine>
                <PFoot>
                  <PanelLink href="/developers/downloads">{t('downloadsOpen')}</PanelLink>
                </PFoot>
              </Panel>
            )}
            <Panel title={t('merchantTitle')} headingId="dev-merchant">
              <PLine>{t('merchantBody')}</PLine>
              <PFoot>
                <PanelLink href="/pay/developer">{t('merchantOpen')}</PanelLink>
              </PFoot>
            </Panel>
          </Column>
        </ToolsPage>
      </div>
    </AppScope>
  );
}

function DocsSearch() {
  const { t } = developersCopy.useCopy();
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setQuery(draft.trim());
  };
  const results = query ? createDocsSearch((id) => t(sectionKey(id)), t('hostsTitle'))(query) : [];
  return (
    <Panel title={t('searchTitle')} headingId="dev-search">
      <form role="search" className="app-searchform" onSubmit={submit}>
        <TextField type="search" label={t('searchLabel')} value={draft} onChange={(event) => setDraft(event.target.value)} />
        <Key variant="grey" type="submit">
          {t('searchButton')}
        </Key>
      </form>
      {query && results.length === 0 ? (
        <p className="app-pline" role="status">
          {t('searchEmpty', { query })}
        </p>
      ) : null}
      {results.length ? (
        <nav aria-label={t('searchMatches', { query })}>
          <Rows>
            {results.map((result) => (
              <li key={result.href}>
                <Row size="one" href={result.href} name={result.title} chevron />
              </li>
            ))}
          </Rows>
        </nav>
      ) : null}
    </Panel>
  );
}
