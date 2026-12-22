import { useState, type FormEvent, type Ref } from 'react';
import { useProduct } from '../../shared/product';
import { Key, Panel, PanelLink, PFoot, PLine, Row, Rows, TextField } from '@intafaced/ui/app';
import { betaDropsLink } from '../../app/beta-links';
import { developersCopy } from './developers-copy';
import { AUDIENCES, SECTIONS, type Section } from './developers-model';
import { createDocsSearch } from './developers-search';
import { blockerKey, sectionKey, type PortalCopy } from './section-words';

function sectionState(section: Section, t: PortalCopy): string | null {
  if (section.page) return null;
  if ('notInBeta' in section) return t('notInBeta');
  if (section.published) return t(betaDropsLink(section.published.href) ? 'notInBeta' : 'published');
  return section.waitsFor ? t('waitsFor', { blocker: t(blockerKey(section.id)) }) : t('unpublished');
}

function DeskSections({ headingRef }: { headingRef?: Ref<HTMLHeadingElement> }) {
  const { t } = developersCopy.useCopy();
  return (
    <section className="dev-sections" aria-labelledby="dev-sections">
      <h2 id="dev-sections" ref={headingRef} tabIndex={-1}>
        {t('back')}
      </h2>
      <div className="dev-sections__grid">
        {AUDIENCES.map((audience) => (
          <section key={audience} className="dev-audience" aria-labelledby={`dev-${audience}`}>
            <h2 id={`dev-${audience}`}>{t(`audience_${audience}` as const)}</h2>
            <p>{t(`audience_${audience}_note` as const)}</p>
            <p className="dev-audience__access" data-testid="developers-access">
              {t(`access_${audience}` as const)}
            </p>
            <ul>
              {SECTIONS.filter((section) => section.audience === audience).map((section) => {
                const state = sectionState(section, t);
                return (
                  <li
                    key={section.id}
                    data-section-state={section.page ? 'page' : section.published ? 'published' : 'waiting'}
                    data-waits-for={section.waitsFor}
                  >
                    <a href={`/developers/${section.id}`}>{t(sectionKey(section.id))}</a>
                    {state ? <small>{state}</small> : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        <section className="dev-audience" aria-labelledby="dev-access">
          <h2 id="dev-access">{t('accessTitle')}</h2>
          <p>{t('accessBody')}</p>
        </section>
        <section className="dev-audience" aria-labelledby="dev-merchant">
          <h2 id="dev-merchant">{t('merchantTitle')}</h2>
          <p>{t('merchantBody')}</p>
          <a className="dev-toollink" href="/pay/developer">
            {t('merchantOpen')}
          </a>
        </section>
      </div>
    </section>
  );
}

export function SectionsPart({ headingRef }: { headingRef?: Ref<HTMLHeadingElement> }) {
  const { t } = developersCopy.useCopy();
  const product = useProduct();
  if (product !== 'phone') return <DeskSections headingRef={headingRef} />;
  return (
    <>
      <Panel title={t('back')} headingId="dev-sections" headingRef={headingRef}>
        <DocsSearch />
      </Panel>
      {AUDIENCES.map((audience) => (
        <Panel surface="ledger" key={audience} title={t(`audience_${audience}` as const)} headingId={`dev-${audience}`}>
          <PLine>{t(`audience_${audience}_note` as const)}</PLine>
          <p className="app-pline" data-testid="developers-access">
            {t(`access_${audience}` as const)}
          </p>
          <Rows>
            {SECTIONS.filter((section) => section.audience === audience).map((section) => {
              const title = t(sectionKey(section.id));
              return (
                <li
                  key={section.id}
                  data-section-state={section.page ? 'page' : section.published ? 'published' : 'waiting'}
                  data-waits-for={section.waitsFor}
                >
                  <Row href={`/developers/${section.id}`} label={title} name={title} sub={sectionState(section, t) ?? undefined} chevron />
                </li>
              );
            })}
          </Rows>
        </Panel>
      ))}
      <Panel surface="ledger" title={t('accessTitle')} headingId="dev-access">
        <PLine>{t('accessBody')}</PLine>
      </Panel>
      <Panel surface="ledger" title={t('merchantTitle')} headingId="dev-merchant">
        <PLine>{t('merchantBody')}</PLine>
        <PFoot>
          <PanelLink href="/pay/developer">{t('merchantOpen')}</PanelLink>
        </PFoot>
      </Panel>
    </>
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
    <>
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
    </>
  );
}
