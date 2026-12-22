import { Fail, Key, Note, Pane, PaneRow, Skel, Stats, Workspace } from '@intafaced/ui/app';
import { refusalCopy } from '../../../data';
import type { Loadable } from '../../../data/types';
import { publicDeskCopy } from '../public-desk-copy';
import { rulebookTime, type Rulebook } from './rulebook-data';
import { rulebookCopy } from './rulebook-copy';

type Version = Rulebook['history']['versions'][number];
type Section = Version['sections'][number];

function pairOf(data: Rulebook): { from: Version; to: Version } | null {
  const versions = data.history.versions;
  const current = versions.find((v) => v.status === 'current');
  if (!current) return null;
  const next = versions.find((v) => v.status === 'upcoming' && v.supersedes === current.version);
  if (next) return { from: current, to: next };
  const before = versions.find((v) => v.version === current.supersedes);
  return before ? { from: before, to: current } : null;
}

function Compare({ data, at }: { data: Rulebook; at: (iso: string) => string }) {
  const { t } = rulebookCopy.useCopy();
  const d = publicDeskCopy.useCopy().t;
  const pair = pairOf(data);
  if (!pair)
    return (
      <Pane title={d('compareTitle')}>
        <p className="lf-quiet">{d('compareNone')}</p>
      </Pane>
    );
  const { from, to } = pair;
  const byId = (list: readonly Section[]) => new Map(list.map((s) => [s.id, s]));
  const before = byId(from.sections);
  const after = byId(to.sections);
  const ids = [...new Set([...from.sections.map((s) => s.id), ...to.sections.map((s) => s.id)])];
  const named = new Set(to.changedSections);
  const changed = ids.filter(
    (id) =>
      named.has(id) ||
      named.has(after.get(id)?.title ?? before.get(id)?.title ?? '') ||
      before.get(id)?.body !== after.get(id)?.body ||
      before.get(id)?.title !== after.get(id)?.title,
  );
  const head = (v: Version) => (
    <>
      <span className="lf-ver">{v.version}</span>
      <span className="lf-sub">
        {v.status === 'current'
          ? t('statusCurrent')
          : v.status === 'upcoming'
            ? t('statusUpcoming', { at: at(v.effectiveAt) })
            : t('statusSuperseded')}
      </span>
    </>
  );
  return (
    <Pane title={d('compareTitle')} sub={d('compareFromTo', { from: from.version, to: to.version })} flush testId="rulebook-compare">
      {changed.length === 0 ? (
        <p className="lf-quiet lf-pad">{d('compareSame')}</p>
      ) : (
        <table className="app-table lf-facts lf-compare" aria-label={d('compareTitle')}>
          <thead>
            <tr>
              <th scope="col">{d('colSection')}</th>
              <th scope="col">{head(from)}</th>
              <th scope="col">{head(to)}</th>
            </tr>
          </thead>
          <tbody>
            {changed.map((id) => {
              const was = before.get(id);
              const now = after.get(id);
              return (
                <tr key={id} data-changed={id}>
                  <th scope="row">{now?.title ?? was?.title}</th>
                  <td className="lf-pre">{was ? was.body : <span className="lf-sub">{d('notInVersion')}</span>}</td>
                  <td className="lf-pre">{now ? now.body : <span className="lf-sub">{d('notInVersion')}</span>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Pane>
  );
}

function History({ data, at }: { data: Rulebook; at: (iso: string) => string }) {
  const { t } = rulebookCopy.useCopy();
  const d = publicDeskCopy.useCopy().t;
  const upcoming = data.current.upcoming;
  return (
    <div data-rulebook-history>
      {upcoming.length > 0 ? (
        <Pane title={t('upcomingTitle')}>
          <section aria-label={t('upcomingTitle')} data-rulebook-upcoming>
            <ul className="lf-points">
              {upcoming.map((u) => (
                <li key={u.version}>{t('upcomingLine', { version: u.version, at: at(u.effectiveAt) })}</li>
              ))}
            </ul>
          </section>
        </Pane>
      ) : null}
      <Pane title={t('historyTitle')} count={String(data.history.versions.length)} flush>
        {data.history.versions.length === 0 ? (
          <p className="lf-quiet lf-pad">{t('historyEmpty')}</p>
        ) : (
          <table className="app-table lf-facts lf-history" aria-label={t('historyTitle')}>
            <thead>
              <tr>
                <th scope="col">{d('colVersion')}</th>
                <th scope="col">{d('colStatus')}</th>
                <th scope="col">{d('colChanged')}</th>
              </tr>
            </thead>
            <tbody>
              {data.history.versions.map((v) => (
                <tr key={v.version} data-version={v.version} data-status={v.status}>
                  <th scope="row">
                    <span className="lf-ver">{v.version}</span>
                    <span className="lf-sub">
                      <time dateTime={v.effectiveAt}>{at(v.effectiveAt)}</time>
                    </span>
                  </th>
                  <td>
                    {v.status === 'current'
                      ? t('statusCurrent')
                      : v.status === 'upcoming'
                        ? t('statusUpcoming', { at: at(v.effectiveAt) })
                        : t('statusSuperseded')}
                  </td>
                  <td>{v.supersedes === null ? t('changedAll') : v.changedSections.join(', ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Pane>
    </div>
  );
}

export function RulebookDesk({ load }: { load: Loadable<Rulebook> }) {
  const { t, renderedLocale } = rulebookCopy.useCopy();
  const d = publicDeskCopy.useCopy().t;
  const at = (iso: string) => rulebookTime(iso, renderedLocale);
  const data = load.status === 'ready' ? load.data : null;
  const current = data?.current.published ? data.current : null;
  const next = data?.current.upcoming[0];
  const words = load.status === 'refused' ? refusalCopy(load.code) : null;
  return (
    <div className="lf-room" data-room="rulebook" data-published={current ? 'true' : 'false'}>
      <Workspace label={t('title')} sideLabel={t('historyTitle')} side={data ? <History data={data} at={at} /> : undefined}>
        <Pane level={1} title={t('title')} sub={d('ruleLead')}>
          {current ? (
            <div data-rulebook-meta="">
              <Stats
                label={t('version')}
                items={[
                  { key: 'version', label: t('version'), value: <span data-rulebook-version="">{current.version}</span> },
                  {
                    key: 'effective',
                    label: t('effective'),
                    value: (
                      <time data-effective-at="" dateTime={current.effectiveAt}>
                        {at(current.effectiveAt)}
                      </time>
                    ),
                  },
                  { key: 'published', label: t('published'), value: <time dateTime={current.publishedAt}>{at(current.publishedAt)}</time> },
                  { key: 'sections', label: d('ruleSections'), value: String(current.sections.length) },
                  {
                    key: 'next',
                    label: d('ruleNext'),
                    value: next ? d('ruleNextLine', { version: next.version, at: at(next.effectiveAt) }) : d('ruleNextNone'),
                  },
                ]}
              />
            </div>
          ) : null}
        </Pane>
        {load.status === 'loading' ? (
          <Pane fill>
            <Skel rows={6} label={d('loading')} />
          </Pane>
        ) : words ? (
          <Pane>
            <Fail name={words.title} sub={words.body} />
          </Pane>
        ) : load.status !== 'ready' ? (
          <Pane>
            <Fail
              name={t('unreachableTitle')}
              sub={t('unreachableBody')}
              action={
                <Key variant="line" href="/rulebook">
                  {t('retry')}
                </Key>
              }
            />
          </Pane>
        ) : !current ? (
          <Pane>
            <Note name={t('unpublishedTitle')} sub={t('unpublishedBody')} />
          </Pane>
        ) : (
          <>
            <PaneRow cols="minmax(0, 1fr) minmax(0, 3fr)">
              <Pane title={t('onThisPage')} count={String(current.sections.length)}>
                <nav aria-label={t('onThisPage')}>
                  <ol className="lf-toc">
                    {current.sections.map((s) => (
                      <li key={s.id}>
                        <a href={`#rulebook-${s.id}`}>{s.title}</a>
                      </li>
                    ))}
                  </ol>
                </nav>
              </Pane>
              <Pane title={d('rulesTitle')} sub={current.version}>
                <div data-rulebook-body="" className="lf-rules">
                  {current.sections.map((s) => (
                    <section key={s.id} id={`rulebook-${s.id}`} data-section={s.title} aria-labelledby={`rulebook-h-${s.id}`}>
                      <h3 id={`rulebook-h-${s.id}`}>{s.title}</h3>
                      <p className="lf-pre">{s.body}</p>
                    </section>
                  ))}
                </div>
              </Pane>
            </PaneRow>
            {data ? <Compare data={data} at={at} /> : null}
          </>
        )}
      </Workspace>
    </div>
  );
}
