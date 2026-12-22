import { Fragment, useRef } from 'react';
import { SUPPORT_KB_SECTION } from '@intafaced/contracts/support-kb-section-procedures';
import { SUPPORT_HELP_CENTRE_OFF } from '@intafaced/contracts/support-help-centre';
import { DeadEnd, Icon, Key, Panel, Row, Rows } from '@intafaced/ui/app';
import { callAs, type ApiResult } from '../../../shared/api';
import { useFocusStep } from '../../../shared/focus-step';
import { useResource } from '../../../shared/resource';
import { useSession } from '../../session';
import { HELP_SECTION_WINDOW, helpCategoryHref, helpSectionAnswer, helpSectionHref, type HelpLibraryPath } from '../help-library';
import { FailureNote, Waiting } from '../../more';
import { answerOf, type Answer } from './help-answers';
import { AnswerRows, HelpBrowse, type HelpReads } from './HelpHome';
import { helpHomeCopy as copy } from './help-home-copy';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

function Crumbs({ category, name }: { category?: { id: string; name: string }; name?: string }) {
  const { t } = copy.useCopy();
  return (
    <nav className="app-crumbs" aria-label={t('crumbs')}>
      <a href="/help" className="app-link" data-testid="help-link">
        {t('help')}
      </a>
      {category && (
        <>
          <Icon name="chev" small />
          <a href={helpCategoryHref(category.id)} className="app-link" lang="en">
            {category.name}
          </a>
        </>
      )}
      {name && (
        <>
          <Icon name="chev" small />
          <span lang="en">{name}</span>
        </>
      )}
    </nav>
  );
}

function Loading() {
  const { t } = copy.useCopy();
  return (
    <Panel>
      <Crumbs />
      <div className="app-panel__body">
        <Waiting label={t('loadingTopics')} />
      </div>
    </Panel>
  );
}

function Refused({ kind }: { kind: 'off' | 'missing' }) {
  const { t } = copy.useCopy();
  return (
    <Panel testId={kind === 'off' ? 'help-centre-off' : 'help-topic-missing'}>
      <DeadEnd
        title={t(kind === 'off' ? 'offTitle' : 'topicMissing')}
        icon="book"
        keys={
          <Key variant="lime" href="/help">
            {t('backToHelp')}
          </Key>
        }
      >
        <p>{t(kind === 'off' ? 'offBody' : 'topicMissingBody')}</p>
      </DeadEnd>
    </Panel>
  );
}

function Unread({ failure, reload }: { failure: Failed; reload: () => void }) {
  const { t } = copy.useCopy();
  if (failure.message === SUPPORT_HELP_CENTRE_OFF) return <Refused kind="off" />;
  if (failure.status === 404) return <Refused kind="missing" />;
  return (
    <Panel>
      <Crumbs />
      <div className="app-panel__body">
        <div lang="und">
          <FailureNote result={failure} />
        </div>
        <div className="app-keys">
          <Key variant="grey" onPress={reload}>
            {t('retry')}
          </Key>
        </div>
      </div>
    </Panel>
  );
}

function TopicHead({ name, count }: { name: string; count: number }) {
  const { t } = copy.useCopy();
  const heading = useRef<HTMLHeadingElement | null>(null);
  useFocusStep([name], () => heading.current);
  return (
    <div className="app-panel__head">
      <h1 className="app-head" ref={heading} tabIndex={-1}>
        <span lang="en">{name}</span>
        <span className="app-panel__count">{t('publishedCount', { count: String(count) })}</span>
      </h1>
    </div>
  );
}

function CategoryPage({ id, topics, published }: { id: string } & HelpReads) {
  const { t } = copy.useCopy();
  const library = topics.resource;
  const read = published.resource;
  if (library.status === 'loading' || read.status === 'loading') return <Loading />;
  if (library.status === 'failed') return <Unread failure={library.failure} reload={topics.reload} />;
  if (read.status === 'failed') return <Unread failure={read.failure} reload={published.reload} />;
  const category = library.data.categories.find((row) => row.id === id);
  if (!category) return <Refused kind="missing" />;
  const answers = read.data.map((article) => answerOf(article, library.data.categories));
  const inSection = (section: string) => answers.filter((answer) => answer.article.sectionId === section);
  return (
    <>
      <Panel>
        <Crumbs name={category.name} />
        <TopicHead name={category.name} count={answers.filter((answer) => answer.topic?.id === category.id).length} />
        {category.sections.length === 0 && (
          <div className="app-panel__body">
            <p className="app-label app-t2" role="status">
              {t('topicEmpty')}
            </p>
          </div>
        )}
        {category.sections.map((section) => (
          <Section key={section.id} name={section.name} href={helpSectionHref(section.id)} answers={inSection(section.id)} />
        ))}
      </Panel>
      <Panel>
        <Rows>
          <li>
            <Row lead={<Icon name="spark" small />} name={t('learn')} sub={t('learnSub')} href="/learn" testId="help-learn" chevron />
          </li>
        </Rows>
      </Panel>
    </>
  );
}

function Section({ name, href, answers }: { name: string; href: string; answers: readonly Answer[] }) {
  const { t } = copy.useCopy();
  return (
    <Fragment>
      <h2 className="app-subhead">
        <a href={href} lang="en">
          {name}
        </a>
        <span className="app-t3">{answers.length}</span>
      </h2>
      {answers.length > 0 ? (
        <AnswerRows answers={answers} label={name} topicless />
      ) : (
        <div className="app-panel__body">
          <p className="app-label app-t2">{t('sectionEmpty')}</p>
        </div>
      )}
    </Fragment>
  );
}

function SectionPage({ id }: { id: string }) {
  const { t } = copy.useCopy();
  const { api, userId } = useSession();
  const page = useResource(
    (signal) => callAs(api, SUPPORT_KB_SECTION, { sectionId: id, limit: HELP_SECTION_WINDOW }, helpSectionAnswer, { signal }),
    `help-section:${id}:${userId ?? 'public'}`,
  );
  const read = page.resource;
  if (read.status === 'loading') return <Loading />;
  if (read.status === 'failed') return <Unread failure={read.failure} reload={page.reload} />;
  const { category, section, articles } = read.data;
  const answers = articles.map((article) => answerOf(article, []));
  return (
    <Panel>
      <Crumbs category={category} name={section.name} />
      <TopicHead name={section.name} count={answers.length} />
      {answers.length > 0 ? (
        <AnswerRows answers={answers} label={section.name} topicless />
      ) : (
        <div className="app-panel__body" role="status">
          <p className="app-label app-t2">{t('sectionEmpty')}</p>
        </div>
      )}
    </Panel>
  );
}

export function HelpLibraryRoom({ at }: { at: Exclude<HelpLibraryPath, null> }) {
  return (
    <HelpBrowse
      key={at.id}
      place={at}
      topic={({ topics, published }) =>
        at.kind === 'category' ? <CategoryPage id={at.id} topics={topics} published={published} /> : <SectionPage id={at.id} />
      }
    />
  );
}
