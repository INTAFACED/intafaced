import { Text as KitText } from '@intafaced/ui/lit';
import { ACADEMY_PUBLIC_CURRICULUM_ITEM } from '@intafaced/contracts/academy-public-curriculum-item-procedures';
import { ACADEMY_PUBLIC_CURRICULUM_RELATED } from '@intafaced/contracts/academy-public-curriculum-related-procedures';
import { safeReturnTo } from '../../../app/navigation';
import { useResource } from '../../../shared/resource';
import { useApi } from '../../session';
import { t as copyText } from '../copy';
import { academyLmsCopy as copy } from '../academy-lms-copy';
import { isAcademyPath } from '../academy-lms';
import { kindLabel, pathLabel } from '../academy-labels';
import { AcademyRefusal } from '../academy-refusal';
import { Section, Waiting } from '../volt-parts';
import { LessonBody } from './lesson-body';

function SignIn() {
  const { Copy } = copy.useCopy();
  const here = safeReturnTo(location.pathname + location.search);
  return (
    <a className="lt-button lt-button-primary" href={`/login?redirect=${encodeURIComponent(here)}`}>
      <Copy k="publicSignIn" />
    </a>
  );
}

/** The visitor's way on from a lesson: why to sign in, and the sign-in link back to this address. */
export function PublicSignIn() {
  return (
    <>
      <p className="lt-hint">
        <copy.Copy k="publicSignInPrompt" />
      </p>
      <SignIn />
    </>
  );
}

export function PublicLesson({ slug }: { slug: string }) {
  const api = useApi();
  const { t, Copy } = copy.useCopy();
  const lesson = useResource((signal) => api.call(ACADEMY_PUBLIC_CURRICULUM_ITEM, { slug }, { signal }), `public-item:${slug}`);
  if (lesson.resource.status === 'loading') return <Waiting />;
  if (lesson.resource.status === 'failed')
    return (
      <Section title={copyText('academy.learning')} className="lt-stack">
        <AcademyRefusal failure={lesson.resource.failure} retry={lesson.reload} />
        <SignIn />
      </Section>
    );
  const data = lesson.resource.data;
  return (
    <Section title={data.title} className="lt-stack">
      <nav className="lt-actions" aria-label={t('breadcrumb')}>
        <a className="lt-link lt-link-alone" href="/academy">
          <Copy k="crumbAcademy" />
        </a>
        <span aria-hidden="true">/</span>
        <span>{isAcademyPath(data.path) ? pathLabel(t, data.path) : data.path}</span>
      </nav>
      <div data-testid="academy-lms-meta" className="lt-actions lt-hint">
        <span>{kindLabel(t, data.kind)}</span>
        <span>
          <Copy k="minutes" params={{ minutes: data.estimatedMinutes }} />
        </span>
      </div>
      {data.objectives.length > 0 && (
        <section className="lt-stack" aria-label={t('publicObjectives')}>
          <KitText as="h3" variant="label">
            {t('publicObjectives')}
          </KitText>
          <ul className="lt-stack" lang="und">
            {data.objectives.map((objective) => (
              <li key={objective}>{objective}</li>
            ))}
          </ul>
        </section>
      )}
      <article data-testid="more-body" className="lt-prose" lang="und">
        <LessonBody body={data.body} title={data.title} />
      </article>
      <p className="lt-hint">
        <Copy k="publicSignInPrompt" />
      </p>
      <SignIn />
    </Section>
  );
}

export function PublicRelated({ slug }: { slug: string }) {
  const api = useApi();
  const related = useResource(
    (signal) => api.call(ACADEMY_PUBLIC_CURRICULUM_RELATED, { slug, limit: 5 }, { signal }),
    `public-related:${slug}`,
  );
  return related.resource.status === 'ready' ? <RelatedItems rows={related.resource.data} /> : null;
}

export function RelatedItems({ rows }: { rows: readonly { slug: string; title: string }[] }) {
  const { t } = copy.useCopy();
  if (rows.length === 0) return null;
  return (
    <Section title={t('publicRelated')}>
      <ul className="lt-stack">
        {rows.map((row) => (
          <li key={row.slug}>
            <a className="lt-link lt-link-alone" href={`/academy/${encodeURIComponent(row.slug)}`} lang="und">
              {row.title}
            </a>
          </li>
        ))}
      </ul>
    </Section>
  );
}
