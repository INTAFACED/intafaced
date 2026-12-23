import { useRef, useState, type ReactNode } from 'react';
import { SUPPORT_KB_SEARCH_CLICK } from '@intafaced/contracts/support-customer-procedures';
import {
  BentoGrid,
  BentoTile,
  ChipGroup,
  DeadEnd,
  HelpSearch,
  Icon,
  Key,
  Pane,
  Panel,
  PhoneHead,
  Row,
  Rows,
  OnlyOn,
  useAppProduct,
} from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-wayin.css';
import { useFocusStep } from '../../../shared/focus-step';
import { useTimeout } from '../../../shared/outside';
import { utcDay } from '../../../shared/time';
import { useSession } from '../../session';
import { FailureNote, LearnPart, Waiting } from '../../more';
import { helpCentreSwitchedOff, useHelpCentre } from '../help-centre';
import { helpHref } from '../help-guards';
import { helpCategoryHref, type HelpLibraryPath } from '../help-library';
import { HostDispatch } from '../HostDispatch';
import { AskAPerson, AskUs, MyRequests, OfficialCheck, TalkToAPerson, useMyRequests, useServiceStatus } from './HelpPanels';
import { GetAppPart } from './GetAppPart';
import { MulePolicyPart } from './MulePolicyRoom';
import { OfficialChannelsPart } from './OfficialChannelsRoom';
import {
  answerOf,
  answersFor,
  matchingAnswers,
  sectionLine,
  topicIcon,
  usePerson,
  usePublishedAnswers,
  useRankedIds,
  useTopics,
  type Answer,
  type Person,
  type Topic,
} from './help-answers';
import { helpHomeCopy as copy } from './help-home-copy';
import type { HelpPart } from './help-part';
import { AnswerIndex, AnswerTable, HelpDeskFrame, HelpFigures, HelpRail, LibraryRail, railRead, type HelpPlace } from './HelpDesk';
import { helpDeskCopy } from './help-desk-copy';

const POPULAR_SHOWN = 6;
const CLOSE_SHOWN = 3;
const TOPIC_ANSWERS_SHOWN = 2;
const SEARCH_PAUSE_MS = 600;
const QUERY_MAX = 200;

type T = ReturnType<typeof copy.useCopy>['t'];

const CHIPS = {
  new: [
    ['chipTestMoney', 'test money'],
    ['chipPasskey', 'passkey'],
    ['chipFirstOrder', 'first order'],
  ],
  funded: [
    ['chipDeposit', 'deposit'],
    ['chipWithdraw', 'withdraw'],
    ['chipFees', 'fees'],
  ],
  trading: [
    ['chipLiquidation', 'liquidation'],
    ['chipFunding', 'funding'],
    ['chipClose', 'close a position'],
  ],
} as const satisfies Record<Person, readonly (readonly [string, string])[]>;

const TOPIC_LINES: Readonly<Record<string, 'lineMoney' | 'lineFees'>> = { 'deposits-withdrawals': 'lineMoney', 'fees-limits': 'lineFees' };

const HEADS = { new: 'firstDay', funded: 'popular', trading: 'openPositions' } as const;

const topicLine = (topic: Topic, t: T): string => {
  const own = TOPIC_LINES[topic.id];
  return own ? t(own) : sectionLine(topic);
};

const answerCount = (t: T, count: number) => t('answers', { count });

function HelpFrame({ children, testId, busy }: { children: ReactNode; testId?: string; busy?: boolean }) {
  const { t, languageFor } = copy.useCopy();
  return (
    <div data-room="help" data-testid="help" lang={languageFor('title')}>
      <PhoneHead title={t('help')} />
      <div data-system="app" className="app-shell" data-testid={testId}>
        <div className="app-cols" aria-busy={busy || undefined}>
          {children}
        </div>
      </div>
    </div>
  );
}

export function AnswerRows({
  answers,
  label,
  topicless = false,
  onOpen,
}: {
  answers: readonly Answer[];
  label: string;
  topicless?: boolean;
  onOpen?: (answer: Answer) => void;
}) {
  const { t } = copy.useCopy();
  return (
    <Rows label={label}>
      {answers.map((answer) => {
        const minutes = t('minutes', { count: String(answer.minutes) });
        return (
          <li key={answer.article.id}>
            <Row
              testId="help__row"
              lead={<Icon name="book" small />}
              name={
                <span lang={answer.title ? answer.language : undefined} data-testid="help__title">
                  {answer.title ?? t('answerUntitled')}
                </span>
              }
              sub={
                topicless || !answer.topic ? (
                  minutes
                ) : (
                  <>
                    <span lang="en">{answer.topic.name}</span> · {minutes}
                  </>
                )
              }
              href={helpHref(answer.article.id)}
              onPress={onOpen && (() => onOpen(answer))}
              chevron
            />
          </li>
        );
      })}
    </Rows>
  );
}

function Topics({ topics, answers }: { topics: readonly Topic[]; answers: readonly Answer[] }) {
  return (
    <ul className="app-topics">
      {topics.map((topic) => {
        const own = answers.filter((answer) => answer.topic?.id === topic.id);
        return <TopicTile key={topic.id} topic={topic} answers={own} />;
      })}
    </ul>
  );
}

function TopicTile({ topic, answers }: { topic: Topic; answers: readonly Answer[] }) {
  const { t, languageFor } = copy.useCopy();
  const ownLine = TOPIC_LINES[topic.id];
  const lineLanguage = ownLine ? languageFor(ownLine) : 'en';
  const line = topicLine(topic, t);
  const count = answerCount(t, answers.length);
  return (
    <li>
      <a className="app-topic" href={helpCategoryHref(topic.id)} aria-label={`${topic.name}, ${count}`}>
        <span className="app-row__lead">
          <Icon name={topicIcon(topic.id)} small />
        </span>
        <span className="app-topic__main">
          <span className="app-topic__name" lang="en">
            {topic.name}
          </span>
          {line && (
            <OnlyOn on="phone">
              <span className="app-topic__sub" lang={lineLanguage}>
                {line}
              </span>
            </OnlyOn>
          )}
        </span>
        <OnlyOn on="desktop">
          <span className="app-topic__n">
            {count}
            {line && <span lang={lineLanguage}> · {line}</span>}
          </span>
        </OnlyOn>
        <OnlyOn on="phone">
          <span className="app-topic__n">{answers.length}</span>
        </OnlyOn>
        <OnlyOn on="phone">
          <span className="app-row__chev">
            <Icon name="chev" small />
          </span>
        </OnlyOn>
        {answers.length > 0 && (
          <OnlyOn on="desktop">
            <span className="app-topic__tops">
              {answers.slice(0, TOPIC_ANSWERS_SHOWN).map((answer) => (
                <span key={answer.article.id} lang={answer.language}>
                  {answer.title ?? t('answerUntitled')}
                </span>
              ))}
            </span>
          </OnlyOn>
        )}
      </a>
    </li>
  );
}

function BrowseByTopic({ topics, answers }: { topics: ReturnType<typeof useTopics>; answers: readonly Answer[] }) {
  const { t } = copy.useCopy();
  const read = topics.resource;
  const count = read.status === 'ready' ? read.data.categories.length : 0;
  return (
    <nav className="app-panel" aria-label={t('browse')} data-testid="help-library">
      <div className="app-panel__head">
        <h2 className="app-head">
          {t('browse')}
          {count > 0 && <span className="app-panel__count">{t('topicCount', { count })}</span>}
        </h2>
      </div>
      {read.status === 'ready' && count > 0 ? (
        <Topics topics={read.data.categories} answers={answers} />
      ) : (
        <div className="app-panel__body">
          {read.status === 'loading' ? (
            <Waiting label={t('loadingTopics')} />
          ) : (
            <p className="app-label app-t2" role="status">
              {t(read.status === 'failed' ? 'topicsUnread' : 'noTopics')}
            </p>
          )}
          {read.status === 'failed' && (
            <div className="app-keys">
              <Key variant="grey" onPress={topics.reload}>
                {t('retry')}
              </Key>
            </div>
          )}
        </div>
      )}
    </nav>
  );
}

const PARTS = { 'mule-policy': MulePolicyPart, learn: LearnPart, 'official-channels': OfficialChannelsPart, app: GetAppPart } as const;
const PART_HREF = {
  'mule-policy': '/help/mule-policy',
  learn: '/learn',
  'official-channels': '/help/official-channels',
  app: '/app',
} as const;

function HelpSide({
  requests,
  status,
  query = '',
  found = true,
  official = true,
  figures,
}: {
  requests: ReturnType<typeof useMyRequests>;
  status: ReturnType<typeof useServiceStatus>;
  query?: string;
  found?: boolean;
  official?: boolean;
  figures?: ReactNode;
}) {
  return (
    <>
      {figures}
      <MyRequests requests={requests} />
      <TalkToAPerson status={status} query={query} found={found} />
      {official && <OfficialCheck />}
    </>
  );
}

function HelpPartPage({ at }: { at: HelpPart }) {
  const { t } = copy.useCopy();
  const heading = useRef<HTMLHeadingElement | null>(null);
  useFocusStep([at], () => heading.current);
  const requests = useMyRequests();
  const status = useServiceStatus();
  const desktop = useAppProduct() === 'desktop';
  const Part = PARTS[at];
  if (desktop && at === 'learn')
    return (
      <LearnPart
        headingRef={heading}
        desk={{
          title: t('title'),
          back: (
            <a href="/help" className="app-link" data-testid="help-link">
              {t('backToHelp')}
            </a>
          ),
        }}
      />
    );
  if (desktop)
    return (
      <HelpDeskFrame
        rail={<LibraryRail place={{ kind: 'part', href: PART_HREF[at] }} />}
        side={<HelpSide requests={requests} status={status} official={at !== 'official-channels'} />}
      >
        <Pane flush testId="help-part">
          <h1 className="app-helptitle help-sr" data-sr-only>
            {t('title')}
          </h1>
          <nav className="help-crumbs" aria-label={t('crumbs')}>
            <a href="/help" className="app-link" data-testid="help-link">
              {t('backToHelp')}
            </a>
          </nav>
          <div className="help-read">
            <Part headingRef={heading} />
          </div>
        </Pane>
        {at === 'official-channels' && (
          <div className="help-hosts">
            <HostDispatch />
          </div>
        )}
      </HelpDeskFrame>
    );
  return (
    <HelpFrame>
      <header className="app-c12">
        <h1 className="app-title">{t('title')}</h1>
      </header>
      <div className="app-c8 app-col">
        <Panel>
          <nav className="app-crumbs" aria-label={t('crumbs')}>
            <a href="/help" className="app-link" data-testid="help-link">
              {t('backToHelp')}
            </a>
          </nav>
          <div className="app-panel__body">
            <Part headingRef={heading} />
          </div>
        </Panel>
        {at === 'official-channels' && <HostDispatch />}
      </div>
      <div className="app-c4 app-col">
        <MyRequests requests={requests} />
        <TalkToAPerson status={status} />
      </div>
    </HelpFrame>
  );
}

export function HelpHome({ at }: { at?: HelpPart | undefined }) {
  return at ? <HelpPartPage at={at} /> : <HelpBrowse />;
}

export type HelpReads = { topics: ReturnType<typeof useTopics>; published: ReturnType<typeof usePublishedAnswers> };

export function HelpBrowse({ topic, place }: { topic?: (reads: HelpReads) => ReactNode; place?: Exclude<HelpLibraryPath, null> }) {
  const { t } = copy.useCopy();
  const copyDesk = helpDeskCopy.useCopy();
  const { api } = useSession();
  const helpCentre = useHelpCentre();
  const published = usePublishedAnswers();
  const topics = useTopics();
  const requests = useMyRequests();
  const status = useServiceStatus();
  const person = usePerson();
  const desktop = useAppProduct() === 'desktop';
  const [typed, setTyped] = useState('');
  const [asked, setAsked] = useState('');
  const query = typed.trim();
  useTimeout(() => setAsked(query), query === asked ? null : SEARCH_PAUSE_MS, query);
  const read = published.resource;
  const off = helpCentreSwitchedOff(helpCentre, read.status === 'failed' ? read.failure : null);
  const ranked = useRankedIds(asked, !off && read.status === 'ready');
  const shelf = topics.resource.status === 'ready' ? topics.resource.data.categories : [];
  const answers = read.status === 'ready' ? read.data.map((article) => answerOf(article, shelf)) : [];
  const found = matchingAnswers(answers, query, ranked.status === 'ready' && asked === query ? ranked.data : []);
  const settled = asked === query && ranked.status !== 'loading';
  const missed = query !== '' && read.status === 'ready' && found.length === 0 && settled;
  const opened = (answer: Answer) => {
    const id = answer.article.id;
    void api.call(SUPPORT_KB_SEARCH_CLICK, {
      articleId: id,
      query,
      clientRequestId: `kb-click:${utcDay(Date.now())}:${id}:${query.toLocaleLowerCase()}`.slice(0, QUERY_MAX),
    });
  };
  const figures = (
    <BentoGrid cols={3}>
      <BentoTile label={t('publishedAnswers')} value={!off && read.status === 'ready' ? String(answers.length) : '\u2014'} />
      <BentoTile label={t('myRequests')} value={requests.openCount === null ? '\u2014' : t('openCount', { count: requests.openCount })} />
      {status.known ? <BentoTile label={t('status')} value={status.word} /> : null}
    </BentoGrid>
  );
  const chips = CHIPS[person ?? 'funded'];
  const head = (
    <section className="app-c12 app-helphead" aria-label={t('searchHelp')}>
      <h1 className="app-title">{t('title')}</h1>
      {!off && (
        <HelpSearch
          label={t('searchLabel')}
          words={typed}
          onType={setTyped}
          onSearch={() => setAsked(query)}
          maxLength={QUERY_MAX}
          note={missed ? t('noMatches') : undefined}
          testId="help-search"
        />
      )}
      {!off && <AskAPerson query={query} found={!missed} />}
      <OnlyOn on="desktop">
        <div className="app-helphead__figs">{figures}</div>
      </OnlyOn>
      {!off && (
        <div className="app-helphead__chips">
          <ChipGroup
            quick
            label={t('askedOften')}
            chosen={null}
            options={chips.map(([key, words]) => ({ id: words, label: t(key) }))}
            onChoose={(words) => {
              setTyped(words);
              setAsked(words);
            }}
          />
        </div>
      )}
    </section>
  );
  const shelfRead = railRead(topics.resource.status, off);
  const deskPlace: HelpPlace = place ? (place.kind === 'category' ? { kind: 'topic', id: place.id } : place) : { kind: 'home' };
  const rail = <HelpRail topics={shelf} answers={off ? [] : answers} place={deskPlace} read={shelfRead} />;
  const deskSide = (
    <HelpSide
      requests={requests}
      status={status}
      query={query}
      found={!missed}
      official={!missed && !topic}
      figures={
        <HelpFigures
          answers={!off && read.status === 'ready' ? answers.length : null}
          topics={topics.resource.status === 'ready' ? shelf.length : null}
          open={requests.openCount}
          status={status}
        />
      }
    />
  );
  if (desktop && helpCentre.status === 'loading' && !off)
    return (
      <HelpDeskFrame rail={rail} side={deskSide} busy>
        <Pane title={t('title')} level={1}>
          <Waiting />
        </Pane>
      </HelpDeskFrame>
    );
  if (desktop && off)
    return (
      <HelpDeskFrame rail={rail} side={deskSide} testId="help-centre-off">
        <Pane title={t('title')} level={1}>
          <DeadEnd title={t('offTitle')} icon="book">
            <p>{t('offBody')}</p>
          </DeadEnd>
        </Pane>
      </HelpDeskFrame>
    );
  if (helpCentre.status === 'loading' && !off)
    return (
      <HelpFrame busy>
        <header className="app-c12">
          <h1 className="app-title">{t('title')}</h1>
          <Waiting />
        </header>
      </HelpFrame>
    );
  if (off)
    return (
      <HelpFrame testId="help-centre-off">
        {head}
        <div className="app-c8 app-col">
          <Panel>
            <DeadEnd title={t('offTitle')} icon="book">
              <p>{t('offBody')}</p>
            </DeadEnd>
          </Panel>
          <MyRequests requests={requests} />
        </div>
        <div className="app-c4 app-col">
          <TalkToAPerson status={status} />
          <OfficialCheck />
        </div>
      </HelpFrame>
    );
  const forPerson = answersFor(person, answers, shelf);
  const popularHead = t(person && shelf.length > 0 ? HEADS[person] : 'popular');
  const browse = <BrowseByTopic topics={topics} answers={answers} />;
  const unread = read.status === 'failed' && (
    <Panel title={t('popular')}>
      <div className="app-panel__body">
        <div lang="und">
          <FailureNote result={read.failure} />
        </div>
        <p className="app-label app-t2">{t('answersUnread')}</p>
        <div className="app-keys">
          <Key variant="grey" onPress={published.reload}>
            {t('retry')}
          </Key>
        </div>
      </div>
    </Panel>
  );
  const popular =
    unread ||
    (read.status === 'loading' ? (
      <Panel title={t('popular')}>
        <div className="app-panel__body">
          <Waiting label={t('loadingAnswers')} />
        </div>
      </Panel>
    ) : answers.length === 0 ? (
      <Panel title={t('popular')}>
        <div className="app-panel__body" role="status" data-testid="help-empty">
          <p className="app-label app-t2">{t('noAnswers')}</p>
        </div>
      </Panel>
    ) : (
      <Panel title={popularHead} testId="help-popular">
        <AnswerRows answers={forPerson.slice(0, POPULAR_SHOWN)} label={popularHead} />
      </Panel>
    ));
  const results = (
    <Panel title={t('matching')} count={found.length > 0 ? answerCount(t, found.length) : undefined} testId="help-matches">
      {found.length === 0 && (
        <div className="app-panel__body">
          <Waiting label={t('loadingAnswers')} />
        </div>
      )}
      {settled && ranked.status === 'failed' && (
        <div className="app-panel__body">
          <p className="app-label app-t2" role="status" data-testid="help-search-unranked">
            {t('searchUnread')}
          </p>
        </div>
      )}
      {found.length > 0 && <AnswerRows answers={found} label={t('matching')} onOpen={opened} />}
    </Panel>
  );
  const noMatch = (
    <>
      <section className="app-panel" role="status" aria-label={t('noMatches')} data-testid="help-empty">
        <div className="app-panel__head">
          <h2 className="app-head">{t('noMatchTitle')}</h2>
        </div>
        <div className="app-panel__body">
          <p className="app-label app-t2">{t('noMatchBody')}</p>
          <AskUs query={query} />
        </div>
      </section>
      {answers.length > 0 && (
        <Panel title={t('closeTo')}>
          <AnswerRows answers={closest(answers, query).slice(0, CLOSE_SHOWN)} label={t('closeTo')} />
        </Panel>
      )}
    </>
  );
  if (desktop) {
    const searchPane = (
      <section className="help-find" aria-label={t('searchHelp')}>
        {topic ? null : <h1 className="app-title">{t('title')}</h1>}
        <HelpSearch
          label={t('searchLabel')}
          words={typed}
          onType={setTyped}
          onSearch={() => setAsked(query)}
          maxLength={QUERY_MAX}
          note={missed ? t('noMatches') : undefined}
          testId="help-search"
        />
        <AskAPerson query={query} found={!missed} />
        <div className="help-find__row">
          <ChipGroup
            quick
            label={t('askedOften')}
            chosen={null}
            options={chips.map(([key, words]) => ({ id: words, label: t(key) }))}
            onChoose={(words) => {
              setTyped(words);
              setAsked(words);
            }}
          />
        </div>
      </section>
    );
    const deskPopular =
      unread ||
      (read.status === 'loading' ? (
        <Pane title={t('popular')}>
          <Waiting label={t('loadingAnswers')} />
        </Pane>
      ) : answers.length === 0 ? (
        <Pane title={t('popular')}>
          <div role="status" data-testid="help-empty">
            <p className="app-label app-t2">{t('noAnswers')}</p>
          </div>
        </Pane>
      ) : (
        <>
          <Pane title={popularHead} count={answerCount(t, Math.min(POPULAR_SHOWN, forPerson.length))} flush testId="help-popular">
            <AnswerTable answers={forPerson.slice(0, POPULAR_SHOWN)} topics={shelf} label={popularHead} ranked />
          </Pane>
          {shelf.length > 0 && (
            <Pane title={copyDesk.t('everyAnswer')} count={answerCount(t, answers.length)}>
              <AnswerIndex topics={shelf} answers={answers} />
            </Pane>
          )}
        </>
      ));
    const deskResults = (
      <Pane title={t('matching')} count={found.length > 0 ? answerCount(t, found.length) : undefined} flush testId="help-matches">
        {found.length === 0 && <Waiting label={t('loadingAnswers')} />}
        {settled && ranked.status === 'failed' && (
          <p className="app-label app-t2 help-pad" role="status" data-testid="help-search-unranked">
            {t('searchUnread')}
          </p>
        )}
        {found.length > 0 && <AnswerTable answers={found} topics={shelf} label={t('matching')} onOpen={opened} />}
      </Pane>
    );
    return (
      <HelpDeskFrame rail={rail} side={deskSide}>
        {searchPane}
        {missed ? noMatch : query && read.status === 'ready' ? deskResults : null}
        {topic && !query ? topic({ topics, published }) : null}
        {!query && !topic && deskPopular}
        {query !== '' && unread}
      </HelpDeskFrame>
    );
  }
  return (
    <HelpFrame>
      {head}
      <div className="app-c8 app-col">
        {missed ? noMatch : query && read.status === 'ready' ? results : null}
        {topic && !query ? topic({ topics, published }) : browse}
        {!query && !topic && popular}
        {query !== '' && unread}
      </div>
      <div className="app-c4 app-col">
        <MyRequests requests={requests} />
        <TalkToAPerson status={status} query={query} found={!missed} />
        {!missed && !topic && <OfficialCheck />}
      </div>
    </HelpFrame>
  );
}

function closest(answers: readonly Answer[], query: string): Answer[] {
  const words = query
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 2);
  const shared = (answer: Answer) => words.filter((word) => matchingAnswers([answer], word, []).length > 0).length;
  return answers
    .map((answer, place) => ({ answer, place, shared: shared(answer) }))
    .sort((a, b) => b.shared - a.shared || a.place - b.place)
    .map((row) => row.answer);
}
