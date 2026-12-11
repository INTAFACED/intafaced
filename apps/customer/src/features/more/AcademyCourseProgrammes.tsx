import { ACADEMY_PROGRAMMES_LIST_MAX, type AcademyProgramme } from '@intafaced/contracts/academy-programmes';
import { usePreferences } from '../../shared/preferences';
import { academyLmsCopy as copy } from './academy-lms-copy';
import { academyProgrammeHref, academyVerifyHref, formatDay } from './academy-lms';
import { AcademyRefusal } from './academy-refusal';
import { Waiting } from './volt-parts';
import { useProgrammes } from './AcademyProgrammesList';

const MINE_PAGE = ACADEMY_PROGRAMMES_LIST_MAX;

function Counts({ programme }: { programme: AcademyProgramme }) {
  const { Copy } = copy.useCopy();
  if (programme.courses.length === 0)
    return (
      <p className="lt-muted" data-testid="programme-empty">
        <Copy k="programmeEmpty" />
      </p>
    );
  return (
    <p data-testid="programme-counts">
      <Copy k="programmeCounts" params={programme.counts} />
    </p>
  );
}

export function ProgrammeCertificates() {
  const { t, Copy } = copy.useCopy();
  const { language } = usePreferences();
  const any = useProgrammes(1);
  const mine = useProgrammes(MINE_PAGE, true);
  for (const read of [any, mine]) {
    if (read.resource.status === 'loading') return <Waiting />;
    if (read.resource.status === 'failed') return <AcademyRefusal failure={read.resource.failure} retry={read.reload} />;
  }
  if (any.resource.status !== 'ready' || mine.resource.status !== 'ready') return null;
  if (any.resource.data.length === 0)
    return (
      <p className="lt-muted">
        <Copy k="programmesNone" />
      </p>
    );
  const started = mine.resource.data;
  if (started.length === 0)
    return (
      <p className="lt-muted">
        <Copy k="programmesStartedNone" />
      </p>
    );
  return (
    <div className="lt-stack">
      {started.map((programme) => {
        const cert = programme.certificate;
        const state = cert.state === 'earned' ? (cert.status === 'revoked' ? 'revoked' : 'earned') : 'in_progress';
        return (
          <article key={programme.slug} className="lt-stack" data-certificate={cert.certId} data-state={state}>
            <h4 lang="und">{programme.title}</h4>
            <Counts programme={programme} />
            {cert.state === 'earned' ? (
              <>
                <p role="status">
                  {cert.status === 'revoked' ? (
                    <Copy k="programmeCertRevoked" />
                  ) : (
                    <Copy k="programmeCertEarned" params={{ date: formatDay(cert.grantedAt, language) }} />
                  )}
                </p>
                <p data-testid="programme-certificate-serial">
                  {t('sheetSerial')} <code lang="zxx">{cert.publicId}</code>
                </p>
                <a className="lt-link lt-link-alone" href={academyVerifyHref(cert.publicId)}>
                  <Copy k="programmeCertCheck" />
                </a>
              </>
            ) : (
              <p>
                <Copy k="programmeCertPending" params={{ count: programme.courses.length }} />
              </p>
            )}
            <a className="lt-link lt-link-alone" href={academyProgrammeHref(programme.slug)}>
              <Copy k="programmeOpen" />
            </a>
          </article>
        );
      })}
    </div>
  );
}
