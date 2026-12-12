import { useRef, useState, type FormEvent } from 'react';
import { Button, Field } from '@intafaced/ui/lit';
import { ReadingTemplate } from '@intafaced/ui/lit/templates';
import { betaDropsLink } from '../../app/beta-links';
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
import './developers-home.css';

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
    <div data-testid="developers-home">
      <ReadingTemplate
        title={t('title')}
        description={t('lead')}
        state={{ kind: 'ready' }}
        meta={
          <section aria-labelledby="dev-access">
            <h2 id="dev-access">{t('accessTitle')}</h2>
            <p>{t('accessBody')}</p>
          </section>
        }
        body={
          <>
            {at === 'hosts' ? <HostsPart headingRef={part} /> : null}
            {at === 'downloads' ? <DataDownloadsPart headingRef={part} /> : null}
            {at === 'permissions' ? <PermissionsPart headingRef={part} /> : null}
            {at === 'idempotency' ? <IdempotencyPart headingRef={part} /> : null}
            {at === 'changelog' ? <ChangelogPart headingRef={part} /> : null}
            {at === 'upcoming' ? <UpcomingPart headingRef={part} /> : null}
            {at === 'errors-auth' ? <ErrorsAuthPart headingRef={part} /> : null}
            <DocsSearch />
            {at === 'hosts' ? null : (
              <section aria-labelledby="dev-hosts">
                <h2 id="dev-hosts">{t('hostsTitle')}</h2>
                <p>{t('hostsLead')}</p>
                <a className="lt-link lt-link-alone" href="/developers/hosts">
                  {t('hostsOpen')} <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
                </a>
              </section>
            )}
            {AUDIENCES.map((audience) => (
              <section key={audience} aria-labelledby={`dev-${audience}`}>
                <h2 id={`dev-${audience}`}>{t(`audience_${audience}` as const)}</h2>
                <p>
                  <small>{t(`audience_${audience}_note` as const)}</small>
                </p>
                <p data-testid="developers-access">{t(`access_${audience}` as const)}</p>
                <ul className="lt-list lt-list-rule dev-sections">
                  {SECTIONS.filter((section) => section.audience === audience).map((section) => {
                    const state = sectionState(section, t);
                    return (
                      <li
                        key={section.id}
                        className="lt-row lt-row-between"
                        data-section-state={section.page ? 'page' : section.published ? 'published' : 'waiting'}
                        data-waits-for={section.waitsFor}
                      >
                        <a className="lt-link" href={`/developers/${section.id}`}>
                          {t(sectionKey(section.id))}
                        </a>
                        {state ? (
                          <>
                            {' '}
                            <small className="lt-hint">{state}</small>
                          </>
                        ) : (
                          <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </>
        }
        related={
          <>
            <section aria-labelledby="dev-merchant">
              <h2 id="dev-merchant">{t('merchantTitle')}</h2>
              <p>{t('merchantBody')}</p>
              <a className="lt-link lt-link-alone" href="/pay/developer">
                {t('merchantOpen')} <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
              </a>
            </section>
            {at === 'downloads' ? null : (
              <section aria-labelledby="dev-downloads">
                <h2 id="dev-downloads">{t('downloadsTitle')}</h2>
                <p>{t('downloadsBody')}</p>
                <a className="lt-link lt-link-alone" href="/developers/downloads">
                  {t('downloadsOpen')} <span className="lt-arrow lt-arrow-go" aria-hidden="true" />
                </a>
              </section>
            )}
          </>
        }
      />
    </div>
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
    <section aria-labelledby="dev-search">
      <h2 id="dev-search">{t('searchTitle')}</h2>
      <form role="search" className="lt-field-row" onSubmit={submit}>
        <Field
          type="search"
          label={t('searchLabel')}
          aria-label={t('searchLabel')}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <Button type="submit" tone="secondary">
          {t('searchButton')}
        </Button>
      </form>
      {query && results.length === 0 ? <p role="status">{t('searchEmpty', { query })}</p> : null}
      {results.length ? (
        <nav aria-label={t('searchMatches', { query })}>
          <ul>
            {results.map((result) => (
              <li key={result.href}>
                <a className="lt-link" href={result.href}>
                  {result.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </section>
  );
}
