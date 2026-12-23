import type { ReactNode } from 'react';
import { Icon, PaneRow, Stats, Workspace, type Stat } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/help.css';
import { isHiddenPath } from '../../../app/feature-registry';
import { NO_FIGURE } from '../../../shared/money';
import { helpHref } from '../help-guards';
import { usePublishedAnswers } from '../published-help';
import { helpCategoryHref, helpSectionHref } from '../help-library';
import { answerOf, topicIcon, useTopics, type Answer, type Topic } from './help-answers';
import { helpDeskCopy as copy } from './help-desk-copy';
import { helpHomeCopy } from './help-home-copy';

export type HelpPlace =
  | { kind: 'home' }
  | { kind: 'part'; href: string }
  | { kind: 'topic'; id: string }
  | { kind: 'section'; id: string }
  | { kind: 'article'; id: string; section: string | null };

const PARTS = [
  ['/help/official-channels', 'officialChannels', 'shield'],
  ['/help/mule-policy', 'mulePolicy', 'flag'],
  ['/status', 'status', 'pulse'],
  ['/notice', 'notices', 'bell'],
] as const;

export function HelpDeskFrame({
  rail,
  side,
  children,
  busy,
  testId,
}: {
  rail: ReactNode;
  side: ReactNode;
  children: ReactNode;
  busy?: boolean;
  testId?: string;
}) {
  const { t } = copy.useCopy();
  const home = helpHomeCopy.useCopy();
  return (
    <div data-room="help" data-testid="help" lang={home.languageFor('title')}>
      <div data-system="app" className="app-shell app-scope help-desk" data-testid={testId} aria-busy={busy || undefined}>
        <Workspace side={side} sideLabel={t('helpSide')}>
          <PaneRow cols="var(--help-rail) minmax(0, 1fr)" fill>
            {rail}
            <div className="help-desk__main">{children}</div>
          </PaneRow>
        </Workspace>
      </div>
    </div>
  );
}

const sectionOf = (topics: readonly Topic[], section: string | null) =>
  section === null ? null : (topics.find((topic) => topic.sections.some((row) => row.id === section)) ?? null);

function openTopic(place: HelpPlace, topics: readonly Topic[]): string | null {
  if (place.kind === 'topic') return place.id;
  if (place.kind === 'section') return sectionOf(topics, place.id)?.id ?? null;
  if (place.kind === 'article') return sectionOf(topics, place.section)?.id ?? null;
  return null;
}

export function HelpRail({
  topics,
  answers,
  place,
  read,
}: {
  topics: readonly Topic[];
  answers: readonly Answer[];
  place: HelpPlace;
  read: 'loading' | 'failed' | 'ready';
}) {
  const { t } = copy.useCopy();
  const home = helpHomeCopy.useCopy();
  const open = openTopic(place, topics);
  const openSection = place.kind === 'section' ? place.id : place.kind === 'article' ? place.section : null;
  const parts = PARTS.filter(([href]) => !isHiddenPath(href));
  return (
    <nav className="help-rail" aria-label={home.t('browse')} data-testid="help-library">
      <a className="help-rail__home" href="/help" aria-current={place.kind === 'home' ? 'page' : undefined}>
        <Icon name="book" small />
        <span>{t('allOfHelp')}</span>
        {read === 'ready' && <small>{answers.length}</small>}
      </a>
      <p className="help-rail__label">{t('topics')}</p>
      {read !== 'ready' && <p className="help-rail__note">{home.t(read === 'loading' ? 'loadingTopics' : 'topicsUnread')}</p>}
      {read === 'ready' && topics.length === 0 && <p className="help-rail__note">{home.t('noTopics')}</p>}
      <ul>
        {topics.map((topic) => {
          const count = answers.filter((answer) => answer.topic?.id === topic.id).length;
          const here = topic.id === open;
          const name = (
            <>
              <Icon name={topicIcon(topic.id)} small />
              <span lang="en">{topic.name}</span>
              <small>{count}</small>
            </>
          );
          return (
            <li key={topic.id} data-open={here || undefined}>
              {here ? (
                <span className="help-rail__topic" aria-current={place.kind === 'topic' ? 'page' : 'location'}>
                  {name}
                </span>
              ) : (
                <a
                  className="help-rail__topic"
                  href={helpCategoryHref(topic.id)}
                  aria-label={`${topic.name}, ${home.t('answers', { count })}`}
                >
                  {name}
                </a>
              )}
              {here && topic.sections.length > 0 && (
                <ul>
                  {topic.sections.map((section) => {
                    const inside = answers.filter((answer) => answer.article.sectionId === section.id);
                    const current = section.id === openSection;
                    return (
                      <li key={section.id}>
                        {current && place.kind === 'section' ? (
                          <span className="help-rail__section" aria-current="page">
                            <span lang="en">{section.name}</span>
                            <small>{inside.length}</small>
                          </span>
                        ) : (
                          <a className="help-rail__section" href={helpSectionHref(section.id)}>
                            <span lang="en">{section.name}</span>
                            <small>{inside.length}</small>
                          </a>
                        )}
                        {current && inside.length > 0 && (
                          <ul>
                            {inside.map((answer) => (
                              <li key={answer.article.id}>
                                <a
                                  className="help-rail__answer"
                                  href={helpHref(answer.article.id)}
                                  aria-current={place.kind === 'article' && place.id === answer.article.id ? 'page' : undefined}
                                  lang={answer.language}
                                >
                                  {answer.title ?? home.t('answerUntitled')}
                                </a>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
      {parts.length > 0 && (
        <>
          <p className="help-rail__label">{t('more')}</p>
          <ul>
            {parts.map(([href, key, icon]) => (
              <li key={href}>
                <a
                  className="help-rail__topic"
                  href={href}
                  aria-current={place.kind === 'part' && place.href === href ? 'page' : undefined}
                >
                  <Icon name={icon} small />
                  <span>{t(key)}</span>
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
    </nav>
  );
}

export function AnswerTable({
  answers,
  topics,
  label,
  ranked = false,
  onOpen,
}: {
  answers: readonly Answer[];
  topics: readonly Topic[];
  label: string;
  ranked?: boolean;
  onOpen?: (answer: Answer) => void;
}) {
  const { t } = copy.useCopy();
  const home = helpHomeCopy.useCopy();
  const sectionName = (answer: Answer) =>
    topics.flatMap((topic) => topic.sections).find((section) => section.id === answer.article.sectionId)?.name ?? null;
  return (
    <table className="app-helptable" aria-label={label}>
      <thead>
        <tr>
          {ranked && (
            <th scope="col" className="app-helptable__rank">
              <span className="help-sr">{t('colRank')}</span>
            </th>
          )}
          <th scope="col">{t('colAnswer')}</th>
          <th scope="col" data-col="topic">
            {t('colTopic')}
          </th>
          <th scope="col" data-col="section">
            {t('colSection')}
          </th>
          <th scope="col" className="app-helptable__end" data-col="read">
            {t('colRead')}
          </th>
        </tr>
      </thead>
      <tbody>
        {answers.map((answer, index) => {
          const section = sectionName(answer);
          return (
            <tr key={answer.article.id}>
              {ranked && <td className="app-helptable__rank">{index + 1}</td>}
              <td>
                <a
                  className="app-helptable__name"
                  href={helpHref(answer.article.id)}
                  data-testid="help__row"
                  onClick={onOpen && (() => onOpen(answer))}
                >
                  <Icon name="book" small />
                  <span lang={answer.title ? answer.language : undefined} data-testid="help__title">
                    {answer.title ?? home.t('answerUntitled')}
                  </span>
                </a>
              </td>
              <td data-col="topic">
                {answer.topic ? <span lang="en">{answer.topic.name}</span> : <span className="help-quiet">{t('noTopic')}</span>}
              </td>
              <td data-col="section">
                {section ? <span lang="en">{section}</span> : <span className="help-quiet">{t('noSection')}</span>}
              </td>
              <td className="app-helptable__end">{home.t('minutes', { count: String(answer.minutes) })}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function AnswerIndex({ topics, answers }: { topics: readonly Topic[]; answers: readonly Answer[] }) {
  const { t } = copy.useCopy();
  const home = helpHomeCopy.useCopy();
  const loose = answers.filter((answer) => answer.topic === null);
  const groups = [
    ...topics.map((topic) => ({
      id: topic.id,
      name: topic.name,
      href: helpCategoryHref(topic.id),
      rows: answers.filter((a) => a.topic?.id === topic.id),
    })),
    ...(loose.length ? [{ id: '', name: t('noTopic'), href: null, rows: loose }] : []),
  ].filter((group) => group.rows.length > 0);
  return (
    <div className="help-index">
      {groups.map((group) => (
        <section key={group.id} className="help-index__group" aria-label={group.name}>
          <h3 className="app-helpindex__head">
            {group.href ? (
              <a href={group.href} lang="en">
                {group.name}
              </a>
            ) : (
              group.name
            )}
            <small>{group.rows.length}</small>
          </h3>
          <ul>
            {group.rows.map((answer) => (
              <li key={answer.article.id}>
                <a href={helpHref(answer.article.id)} lang={answer.language}>
                  {answer.title ?? home.t('answerUntitled')}
                </a>
                <small>{home.t('minutes', { count: String(answer.minutes) })}</small>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

export function HelpFigures({
  answers,
  topics,
  open,
  status,
}: {
  answers: number | null;
  topics: number | null;
  open: string | null;
  status: { word: string; works: boolean; known: boolean };
}) {
  const { t } = copy.useCopy();
  const home = helpHomeCopy.useCopy();
  const items: Stat[] = [
    { key: 'answers', label: t('figAnswers'), value: answers === null ? NO_FIGURE : String(answers) },
    { key: 'topics', label: t('figTopics'), value: topics === null ? NO_FIGURE : String(topics) },
    { key: 'open', label: t('figOpen'), value: open === null ? t('signedOut') : home.t('notSolved', { count: open }) },
    {
      key: 'status',
      label: t('figStatus'),
      value: (
        <a className="help-status" href="/status" data-works={status.works || undefined}>
          {status.known ? <i aria-hidden="true" /> : null}
          {status.word}
        </a>
      ),
    },
  ];
  return (
    <div className="help-figures">
      <Stats items={items} label={t('library')} />
    </div>
  );
}

export function railRead(status: 'loading' | 'failed' | 'ready', off: boolean): 'loading' | 'failed' | 'ready' {
  return off ? 'failed' : status;
}

export function LibraryRail({ place }: { place: HelpPlace }) {
  const published = usePublishedAnswers();
  const topics = useTopics();
  const shelf = topics.resource.status === 'ready' ? topics.resource.data.categories : [];
  const answers = published.resource.status === 'ready' ? published.resource.data.map((article) => answerOf(article, shelf)) : [];
  return <HelpRail topics={shelf} answers={answers} place={place} read={railRead(topics.resource.status, false)} />;
}
