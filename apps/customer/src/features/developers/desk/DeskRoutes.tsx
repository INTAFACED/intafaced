import { useRef } from 'react';
import { betaDropsLink } from '../../../app/beta-links';
import { useFocusStep } from '../../../shared/focus-step';
import { ChangelogPart, UpcomingPart } from '../ChangelogPages';
import { isDevelopersPart, developersPart, type DevelopersPart } from '../DevelopersHome';
import { PermissionsPart } from '../DocsPages';
import { ErrorsAuthPart } from '../ErrorsAuthPart';
import { HostsPart } from '../HostsRoom';
import { writtenPage } from '../SectionRoom';
import { SectionsPart } from '../SectionsPart';
import { ServiceStatusPart } from '../ServiceStatusPart';
import { DataDownloadsPart } from '../data-downloads/DataDownloadsRoom';
import { developersCopy } from '../developers-copy';
import { developersRoute, sectionById, SECTIONS, type Section } from '../developers-model';
import { IdempotencyPart } from '../idempotency/IdempotencyPart';
import { blockerKey, sectionKey } from '../section-words';
import { decodeHash, DeskHead, DevDesk, PartHead } from './DevDesk';
import { DeskHome, HomeSide } from './DeskHome';
import { DeskSide, NO_SIDE } from './DeskSide';

function deskAt(path: string, search: string): string {
  const route = developersRoute(path);
  if (route.kind === 'home') return developersPart(search) ?? 'home';
  if (route.kind === 'section') return route.id;
  if (route.kind === 'changelog' || route.kind === 'upcoming' || route.kind === 'errors-auth') return route.kind;
  return path.split(/[?#]/)[0]!.replace(/\/+$/, '') === '/developers' ? (developersPart(search) ?? 'home') : 'unknown';
}

function hashInView(read: HTMLDivElement | null) {
  const id = read ? location.hash.slice(1) : '';
  if (!read || !id) return;
  const target = read.ownerDocument.getElementById(id) ?? read.ownerDocument.getElementById(decodeHash(id));
  if (target && read.contains(target)) target.scrollIntoView({ block: 'center' });
}

function DeskPart({ at }: { at: DevelopersPart }) {
  const part = useRef<HTMLHeadingElement | null>(null);
  useFocusStep([at], () => part.current);
  return (
    <>
      <PartHead />
      <div className="dev-part" data-part={at}>
        {at === 'sections' ? <SectionsPart headingRef={part} /> : null}
        {at === 'hosts' ? <HostsPart headingRef={part} /> : null}
        {at === 'downloads' ? <DataDownloadsPart headingRef={part} /> : null}
        {at === 'permissions' ? <PermissionsPart headingRef={part} /> : null}
        {at === 'idempotency' ? <IdempotencyPart headingRef={part} /> : null}
        {at === 'changelog' ? <ChangelogPart headingRef={part} /> : null}
        {at === 'upcoming' ? <UpcomingPart headingRef={part} /> : null}
        {at === 'errors-auth' ? <ErrorsAuthPart headingRef={part} /> : null}
      </div>
    </>
  );
}

function DeskStatus() {
  const part = useRef<HTMLHeadingElement | null>(null);
  useFocusStep(['status'], () => part.current);
  return (
    <>
      <PartHead />
      <div className="dev-part" data-part="status">
        <ServiceStatusPart headingRef={part} />
      </div>
    </>
  );
}

function DeskWaiting({ section }: { section: Section }) {
  const { t } = developersCopy.useCopy();
  const title = t(sectionKey(section.id));
  const nearby = SECTIONS.filter((other) => other.audience === section.audience && other.page && other.id !== section.id);
  return (
    <div data-testid={`developers-${section.id}`}>
      <DeskHead title={title} lead={`${t('sectionFor')} ${t(`audience_${section.audience}` as const)}`} />
      <section className="dev-wait" role="status" data-waits-for={section.waitsFor}>
        {'notInBeta' in section || (section.published && betaDropsLink(section.published.href)) ? (
          <p>{t('notInBetaBody')}</p>
        ) : section.published ? (
          <a className="dev-wait__go" href={section.published.href}>
            {t('sectionOpenPublished')} <span aria-hidden="true">↗</span>
          </a>
        ) : (
          <p>{section.waitsFor ? t('waitsForBody', { blocker: t(blockerKey(section.id)) }) : t('unpublished')}</p>
        )}
      </section>
      {nearby.length ? (
        <nav className="dev-nearby" aria-label={t(`audience_${section.audience}` as const)}>
          <p>{t(`audience_${section.audience}_note` as const)}</p>
          <ul>
            {nearby.map((other) => (
              <li key={other.id}>
                <a href={`/developers/${other.id}`}>{t(sectionKey(other.id))}</a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}
    </div>
  );
}

function DeskUnknown() {
  const { t } = developersCopy.useCopy();
  return (
    <>
      <DeskHead title={t('unknownTitle')} />
      <p className="dev-wait" role="status">
        {t('unknownBody')}
      </p>
    </>
  );
}

export function DeskRoutes({ path, search }: { path: string; search: string }) {
  const { t } = developersCopy.useCopy();
  const read = hashInView;
  const at = deskAt(path, search);
  const label = t('title');
  if (at === 'home')
    return (
      <DevDesk at="home" side={<HomeSide />} label={label} testId="developers-home" readRef={read}>
        <DeskHome />
      </DevDesk>
    );
  if (isDevelopersPart(at))
    return (
      <DevDesk at={at} side={<DeskSide at={at} />} label={label} testId="developers-home" readRef={read}>
        <DeskPart at={at} />
      </DevDesk>
    );
  if (at === 'status')
    return (
      <DevDesk at={at} side={<DeskSide at={at} />} label={label} readRef={read}>
        <DeskStatus />
      </DevDesk>
    );
  const section = sectionById(at);
  if (!section)
    return (
      <DevDesk at="unknown" side={null} label={label} readRef={read}>
        <DeskUnknown />
      </DevDesk>
    );
  const Written = section.page ? writtenPage(section.id) : null;
  if (Written)
    return (
      <DevDesk at={at} side={NO_SIDE.has(at) ? null : <DeskSide at={at} />} label={label} readRef={read}>
        <Written title={t(sectionKey(at))} />
      </DevDesk>
    );
  return (
    <DevDesk at={at} side={<DeskSide at={at} />} label={label} readRef={read}>
      <DeskWaiting section={section} />
    </DevDesk>
  );
}
