import { useState, type ReactNode } from 'react';
import { Pane, PaneRow, Workspace, useAppProduct } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/learn.css';
import { ReadingTemplate } from '@intafaced/ui/lit/templates';
import { useSession } from '../../session';
import { t as copyText } from '../copy';
import { AcademySectionSwitch } from '../academy-sections';
import { rememberCertificate, selectedCertificate, useLearningState } from '../academy-learning-state';
import { AcademyCourseOutline } from '../AcademyCourseOutline';
import { useKitAcademyAction } from './academy-action-kit';
import { LearningPath, LessonArticle } from './LessonReader';
import { PublicLesson, PublicRelated } from './PublicLessonReader';

export function AcademyReaderRoom({ slug, initialPath, signedIn }: { slug: string; initialPath?: string; signedIn: boolean }) {
  const desk = useAppProduct() === 'desktop';
  if (!signedIn && desk)
    return (
      <ReaderDesk visitor meta={<AcademySectionSwitch current="Learning" />} side={<PublicRelated slug={slug} />}>
        <PublicLesson slug={slug} />
      </ReaderDesk>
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
  return <SignedInReader slug={slug} initialPath={initialPath} desk={desk} />;
}

function ReaderDesk({
  visitor = false,
  meta,
  outline,
  side,
  children,
}: {
  visitor?: boolean;
  meta: ReactNode;
  outline?: ReactNode;
  side: ReactNode;
  children: ReactNode;
}) {
  const article = <div className="ln-article">{children}</div>;
  return (
    <div data-system="app" className="app-shell app-scope ln-room ln-reader" data-academy-visitor={visitor ? 'true' : undefined}>
      <Workspace testId="academy-reader" label={copyText('moreroutes.academy')} sideLabel={copyText('moreroutes.academy')} side={side}>
        <Pane
          level={1}
          title={copyText('moreroutes.academy')}
          sub={copyText('moreroutes.learn.practise.and.join.hosted.sessions')}
          tools={meta}
        />
        {outline ? (
          <PaneRow cols="calc(var(--app-sheet-w) * 0.62) minmax(0, 1fr)" fill>
            <div className="ln-outline">{outline}</div>
            {article}
          </PaneRow>
        ) : (
          article
        )}
      </Workspace>
    </div>
  );
}

function SignedInReader({ slug, initialPath, desk }: { slug: string; initialPath?: string; desk: boolean }) {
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
  if (desk)
    return (
      <>
        <ReaderDesk
          meta={<AcademySectionSwitch current="Learning" onLeave={action.retire} />}
          outline={<AcademyCourseOutline key={slug} itemSlug={slug} refresh={action.result} progress={progressMade} />}
          side={<LearningPath state={state} slug={slug} certId={certId} chooseCertificate={chooseCertificate} />}
        >
          <div className="lt-stack">
            <LessonArticle state={state} certId={certId} action={action} onProgress={onProgress} />
            {action.feedback}
          </div>
        </ReaderDesk>
        {action.dialog}
      </>
    );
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
