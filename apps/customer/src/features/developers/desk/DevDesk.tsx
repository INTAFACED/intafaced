import { useId, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import type { ApiKeyList, ApiKeyRecord } from '@intafaced/contracts/api-keys';
import { AUTH_ERROR_CATALOGUE } from '@intafaced/contracts/auth-errors';
import { LATEST_API_VERSION } from '@intafaced/contracts/api-versions';
import { TRADE_ERROR_CATALOGUE } from '@intafaced/contracts/trade-errors';
import { AppScope, Icon, IconKey, PaneRow, PaneStack, Workspace, useAppProduct } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/developers.css';
import { betaDropsLink } from '../../../app/beta-links';
import { navigate } from '../../../app/location';
import { useTimeout } from '../../../shared/outside';
import { held } from '../../../shared/resource';
import { readDeveloperKeys } from '../../account';
import { useSession } from '../../session';
import { ALL_SECTIONS, useBotPolicyUnset } from '../DevelopersRail';
import { developersCopy } from '../developers-copy';
import { homeCopy } from '../developers-home-copy';
import { liveKeys, type KeysRead } from '../HomeAccount';
import { SECTIONS, type Audience, type Section } from '../developers-model';
import { permissionTable } from '../developers-reference';
import { sectionKey } from '../section-words';
import { useRead } from '../use-read';
import { deskCopy } from './desk-copy';
import { deskSearch, ROUTE_COUNT, STREAM_COUNT } from './desk-model';

const watchHash = (changed: () => void) => {
  window.addEventListener('hashchange', changed);
  window.addEventListener('popstate', changed);
  return () => {
    window.removeEventListener('hashchange', changed);
    window.removeEventListener('popstate', changed);
  };
};

export function useDeskHash(): string {
  const hash = useSyncExternalStore(
    watchHash,
    () => location.hash,
    () => '',
  );
  return decodeHash(hash.slice(1));
}

export function decodeHash(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function chooseHash(id: string) {
  history.replaceState(history.state, '', `${location.pathname}${location.search}#${encodeURIComponent(id)}`);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export function Pick({ id, fallback = false, label, children }: { id: string; fallback?: boolean; label: string; children: ReactNode }) {
  const product = useAppProduct();
  const hash = useDeskHash();
  if (product !== 'desktop') return <>{children}</>;
  return (
    <button type="button" className="dev-pick" aria-pressed={hash ? hash === id : fallback} title={label} onClick={() => chooseHash(id)}>
      {children}
    </button>
  );
}

export function useLiveKeys(): { keys: KeysRead; reload: () => void; cap: number | null } {
  const { api, userId, restoring } = useSession();
  const { read, reload } = useRead((signal) => (userId ? readDeveloperKeys(api, signal) : held<ApiKeyList>()), [api, userId]);
  if (!userId) return { keys: { kind: restoring ? 'loading' : 'signed-out' }, reload, cap: null };
  if (read.status !== 'ready') return { keys: { kind: read.status }, reload, cap: null };
  return { keys: { kind: 'ready', live: liveKeys(read.data) }, reload, cap: read.data.cap.limit };
}

export const liveOf = (keys: KeysRead): readonly ApiKeyRecord[] => (keys.kind === 'ready' ? keys.live : []);

export function CopyKey({ value, label }: { value: string; label: string }) {
  const { t } = deskCopy.useCopy();
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [presses, setPresses] = useState(0);
  useTimeout(() => setState('idle'), presses > 0 ? 2000 : null, presses);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch {
      setState('failed');
    }
    setPresses((count) => count + 1);
  }
  return (
    <span className="dev-copy" data-state={state}>
      <IconKey icon={state === 'copied' ? 'check' : 'copy'} label={label} onPress={() => void copy()} />
      <span className="dev-copy__said" aria-live="polite">
        {state === 'copied' ? t('copied') : state === 'failed' ? t('copyFailed') : ''}
      </span>
    </span>
  );
}

export function DeskHead({
  title,
  lead,
  crumb = true,
  aside,
  tools,
}: {
  title: ReactNode;
  lead?: ReactNode;
  crumb?: boolean;
  aside?: ReactNode;
  tools?: ReactNode;
}) {
  const { t } = developersCopy.useCopy();
  return (
    <header className="dev-head">
      <div className="dev-head__line">
        {crumb ? (
          <a className="dev-crumb" href="/developers">
            {t('title')}
          </a>
        ) : null}
        {aside !== undefined ? <span className="dev-head__aside">{aside}</span> : null}
      </div>
      <div className="dev-head__title">
        <h1>{title}</h1>
        {tools !== undefined ? <div className="dev-head__tools">{tools}</div> : null}
      </div>
      {lead !== undefined ? <p className="dev-lead">{lead}</p> : null}
    </header>
  );
}

export function PartHead({ aside }: { aside?: ReactNode }) {
  const { t } = developersCopy.useCopy();
  return (
    <header className="dev-head dev-head--part">
      <div className="dev-head__line">
        <h1 className="dev-crumb">{t('title')}</h1>
        {aside !== undefined ? <span className="dev-head__aside">{aside}</span> : null}
      </div>
    </header>
  );
}

type RailItem = { id: string; href: string; label: string; meta?: string; note?: string; out?: boolean };
type RailGroup = { title: string; items: RailItem[] };

const COUNTS: Readonly<Record<string, string>> = {
  reference: String(ROUTE_COUNT),
  websocket: String(STREAM_COUNT),
  errors: String(TRADE_ERROR_CATALOGUE.length),
  'errors-auth': String(AUTH_ERROR_CATALOGUE.length),
  permissions: String(permissionTable().length),
};

const SHOWN_ELSEWHERE = new Set(['business-cards']);

function useRailGroups(keys: number | null): RailGroup[] {
  const { t } = developersCopy.useCopy();
  const { t: home } = homeCopy.useCopy();
  const { t: desk } = deskCopy.useCopy();
  const botPolicyUnset = useBotPolicyUnset();
  const item = (section: Section): RailItem => ({
    id: section.id,
    href: section.published ? section.published.href : `/developers/${section.id}`,
    label: t(sectionKey(section.id)),
    ...(COUNTS[section.id] ? { meta: COUNTS[section.id] } : {}),
    ...(section.waitsFor || (section.id === 'bot-policy' && botPolicyUnset) ? { note: home('notPublished') } : {}),
    ...(section.published && !section.published.href.startsWith('/developers') ? { out: true } : {}),
  });
  const of = (...audiences: Audience[]) =>
    SECTIONS.filter(
      (section) => audiences.includes(section.audience) && section.id !== 'quickstart' && !SHOWN_ELSEWHERE.has(section.id),
    ).map(item);
  const exchange = of('exchange').flatMap((entry) =>
    entry.id === 'errors'
      ? [entry, { id: 'errors-auth', href: '/developers/errors/auth', label: desk('railAuthErrors'), meta: COUNTS['errors-auth'] }]
      : [entry],
  );
  const groups: RailGroup[] = [
    {
      title: home('groupStart'),
      items: [
        { id: 'quickstart', href: '/developers/quickstart', label: t('section_quickstart') },
        { id: 'keys', href: '/uc/safe/api-keys', label: home('keysTitle'), ...(keys === null ? {} : { meta: String(keys) }) },
        { id: 'hosts', href: '/developers/hosts', label: t('hostsTitle') },
        { id: 'sections', href: ALL_SECTIONS, label: t('back') },
      ],
    },
    { title: t('audience_exchange'), items: exchange },
    { title: home('groupInstitutional'), items: of('institutional', 'broker') },
    { title: t('audience_embedded'), items: of('embedded') },
    {
      title: t('audience_practice'),
      items: [...of('practice'), { id: 'downloads', href: '/developers/downloads', label: home('downloadsTitle') }],
    },
  ];
  return groups.map((group) => ({ ...group, items: group.items.filter((entry) => !betaDropsLink(entry.href)) }));
}

const HITS = 40;

function stepHits(event: KeyboardEvent<HTMLElement>, list: HTMLElement | null, input: HTMLInputElement | null) {
  if (!list || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return;
  const links = Array.from(list.querySelectorAll<HTMLAnchorElement>('a'));
  if (!links.length) return;
  const index = event.target instanceof HTMLAnchorElement ? links.indexOf(event.target) : -1;
  const next = event.key === 'ArrowDown' ? index + 1 : index - 1;
  event.preventDefault();
  if (next < 0) input?.focus();
  else links[Math.min(next, links.length - 1)]?.focus();
}

function RailSearch({ query, setQuery }: { query: string; setQuery: (next: string) => void }) {
  const { t } = developersCopy.useCopy();
  const { t: desk } = deskCopy.useCopy();
  const [sent, setSent] = useState('');
  const input = useRef<HTMLInputElement | null>(null);
  const list = useRef<HTMLUListElement | null>(null);
  const hint = useId();
  const matches = deskSearch(query, (section) => t(sectionKey(section.id)), [{ href: '/developers/hosts', title: t('hostsTitle') }]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const first = matches[0];
    if (first) navigate(first.href);
    else setSent(query.trim());
  };
  return (
    <div className="dev-find" onKeyDown={(event) => stepHits(event, list.current, input.current)}>
      <form role="search" onSubmit={submit}>
        <Icon name="search" small />
        <input
          ref={input}
          type="search"
          aria-label={t('searchLabel')}
          aria-describedby={hint}
          placeholder={desk('searchPlaceholder')}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setSent('');
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && query) {
              event.preventDefault();
              setQuery('');
              setSent('');
            }
          }}
        />
      </form>
      <p className="dev-find__hint" id={hint}>
        {desk('searchHint', { routes: ROUTE_COUNT })}
      </p>
      {sent && !matches.length ? (
        <p className="dev-find__none" role="status">
          {t('searchEmpty', { query: sent })}
        </p>
      ) : null}
      {matches.length ? (
        <nav aria-label={t('searchMatches', { query })}>
          <p className="dev-find__count">{desk('searchCount', { count: matches.length })}</p>
          <ul ref={list} className="dev-hits">
            {matches.slice(0, HITS).map((match) => (
              <li key={match.href}>
                <a href={match.href}>
                  {match.line ? (
                    <>
                      <code>{match.line}</code>
                      <small>{match.title}</small>
                    </>
                  ) : (
                    <span>{match.title}</span>
                  )}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </div>
  );
}

function DeskRail({ at }: { at: string }) {
  const { t: home } = homeCopy.useCopy();
  const { t: desk } = deskCopy.useCopy();
  const { keys } = useLiveKeys();
  const groups = useRailGroups(keys.kind === 'ready' ? keys.live.length : null);
  const [query, setQuery] = useState('');
  const here = at === 'upcoming' ? 'changelog' : at;
  return (
    <div className="dev-rail">
      <RailSearch query={query} setQuery={setQuery} />
      <nav className="dev-contents" aria-label={home('contents')} hidden={query.trim() !== ''}>
        {groups.map((group) => (
          <div key={group.title}>
            <p className="dev-contents__group">{group.title}</p>
            <ul>
              {group.items.map((entry) => (
                <li key={entry.id}>
                  <a href={entry.href} aria-current={entry.id === here ? 'page' : undefined}>
                    <span className="dev-contents__label">{entry.label}</span>
                    {entry.note !== undefined ? <small className="dev-contents__note">{entry.note}</small> : null}
                    {entry.meta !== undefined ? (
                      <span className="dev-contents__meta" aria-hidden="true">
                        {entry.meta}
                      </span>
                    ) : null}
                    {entry.out ? (
                      <span className="dev-contents__out" aria-hidden="true">
                        <Icon name="out" small />
                      </span>
                    ) : null}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <p className="dev-rail__foot">{desk('version', { version: LATEST_API_VERSION })}</p>
    </div>
  );
}

export function DevDesk({
  at,
  side,
  label,
  testId,
  children,
  readRef,
}: {
  at: string;
  side: ReactNode | null;
  label: string;
  testId?: string;
  children: ReactNode;
  readRef?: Ref<HTMLDivElement>;
}) {
  return (
    <AppScope label={label}>
      <Workspace label={label} testId={testId}>
        <div className="dev-desk" data-side={side === null ? undefined : ''}>
          <PaneRow fill cols={side === null ? 'var(--dev-rail) minmax(0, 1fr)' : 'var(--dev-rail) minmax(0, 1fr) var(--dev-side)'}>
            <PaneStack>
              <DeskRail at={at} />
            </PaneStack>
            <PaneStack>
              <div className="dev-read" ref={readRef}>
                {children}
              </div>
            </PaneStack>
            {side === null ? null : (
              <PaneStack>
                <div className="dev-side">{side}</div>
              </PaneStack>
            )}
          </PaneRow>
        </div>
      </Workspace>
    </AppScope>
  );
}
