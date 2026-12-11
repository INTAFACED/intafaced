// volt-room: /academy/:slug
import { useState } from 'react';
import { ReadingTemplate } from '@intafaced/ui/lit/templates';
import { ACADEMY_PUBLIC_LESSON } from '@intafaced/contracts/academy-public-lesson-procedures';
import { useResource } from '../../../shared/resource';
import { useApi, useSession } from '../../session';
import { AcademyRefusal } from '../academy-refusal';
import { Waiting } from '../volt-parts';
import { t as copyText } from '../copy';
import { AcademySectionSwitch } from '../academy-sections';
import { rememberCertificate, selectedCertificate, useLearningState } from '../academy-learning-state';
import { AcademyCourseOutline } from '../AcademyCourseOutline';
import { useKitAcademyAction } from './academy-action-kit';
import { LearningPath, LessonArticle } from './LessonReader';
import { PublicLesson, PublicRelated, PublicSignIn, RelatedItems } from './PublicLessonReader';
import { StaffLesson } from './StaffLessonReader';

export function AcademyReaderRoom({ slug, initialPath, signedIn }: { slug: string; initialPath?: string; signedIn: boolean }) {
  const api = useApi();
  // A lesson staff gave this address (AC-articles-02) is read the same way signed in or out; any other address is a
  // shipped lesson's, read below. The two never share an address (svc-academy refuses one a shipped lesson holds).
  const staff = useResource((signal) => api.call(ACADEMY_PUBLIC_LESSON, { slug }, { signal }), `public-lesson:${slug}`);
  if (staff.resource.status === 'loading') return <Waiting />;
  if (staff.resource.status === 'ready' || staff.resource.failure.code !== 'academy.curriculum_not_found')
    return (
      <div data-academy-visitor={signedIn ? undefined : 'true'}>
        <ReadingTemplate
          title={copyText('moreroutes.academy')}
          description={copyText('moreroutes.learn.practise.and.join.hosted.sessions')}
          state={{ kind: 'ready' }}
          meta={<AcademySectionSwitch current="Learning" />}
          body={
            staff.resource.status === 'ready' ? (
              <StaffLesson lesson={staff.resource.data} signIn={signedIn ? null : <PublicSignIn />} />
            ) : (
              <AcademyRefusal failure={staff.resource.failure} retry={staff.reload} />
            )
          }
          related={
            // No related lesson, no block: the region isn't drawn at all.
            staff.resource.status === 'ready' && staff.resource.data.related.length > 0 ? (
              <RelatedItems rows={staff.resource.data.related} />
            ) : undefined
          }
        />
      </div>
    );
  if (!signedIn)
    return (
      <div data-academy-visitor="true">
        <ReadingTemplate
          title={copyText('moreroutes.academy')}
          description={copyText('moreroutes.learn.practise.and.join.hosted.sessions')}
          state={{ kind: 'ready' }}
          meta={<AcademySectionSwitch current="Learning" />}
          body={<PublicLesson slug={slug} />}
          related={<PublicRelated slug={slug} />}
        />
      </div>
    );
  return <SignedInReader slug={slug} initialPath={initialPath} />;
}

function SignedInReader({ slug, initialPath }: { slug: string; initialPath?: string }) {
  const { userId } = useSession(),
    action = useKitAcademyAction();
  const [progressMade, setProgressMade] = useState(0);
  const [selection, setSelection] = useState(() => {
    const id = selectedCertificate(userId);
    rememberCertificate(userId, id);
    return { owner: userId, id };
  });
  const certId = selection.owner === userId ? selection.id : selectedCertificate(userId);
  function chooseCertificate(id: string) {
    action.retire();
    rememberCertificate(userId, id);
    setSelection({ owner: userId, id });
  }
  const state = useLearningState({ slug, initialPath, certId, action });
  const onProgress = () => setProgressMade((n) => n + 1);
  return (
    <>
      <ReadingTemplate
        title={copyText('moreroutes.academy')}
        description={copyText('moreroutes.learn.practise.and.join.hosted.sessions')}
        state={{ kind: 'ready' }}
        meta={<AcademySectionSwitch current="Learning" onLeave={action.retire} />}
        toc={<AcademyCourseOutline key={slug} itemSlug={slug} refresh={action.result} progress={progressMade} />}
        body={
          <div className="lt-stack">
            <LessonArticle state={state} certId={certId} action={action} onProgress={onProgress} />
            {action.feedback}
          </div>
        }
        related={<LearningPath state={state} slug={slug} certId={certId} chooseCertificate={chooseCertificate} />}
      />
      {action.dialog}
    </>
  );
}
