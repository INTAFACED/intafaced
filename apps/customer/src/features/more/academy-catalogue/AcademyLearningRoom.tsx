// volt-room: /academy
// volt-room: /academy/learning
import { useState } from 'react';
import { useSession } from '../../session';
import { AcademyHub } from '../AcademyHub';
import { AcademyLearning } from '../AcademyLearning';
import { AcademyMyLearning } from '../AcademyMyLearning';
import { rememberCertificate, selectedCertificate } from '../academy-learning-state';
import { useKitAcademyAction } from '../academy-reader/academy-action-kit';
import { LessonReaderStack } from '../academy-reader/LessonReader';
import { CatalogueTemplate } from '@intafaced/ui/lit/templates';
import { AcademyVisitor, academyCatalogue } from './frame';
import { PublicLearning } from './PublicLearning';

export function AcademyLearningRoom({
  hub,
  signedIn,
  slug,
  initialPath,
}: {
  hub: boolean;
  signedIn: boolean;
  slug?: string;
  initialPath?: string;
}) {
  if (!signedIn)
    return (
      <AcademyVisitor signedIn={false}>
        <CatalogueTemplate
          {...academyCatalogue({ current: 'Learning' })}
          featured={hub ? <AcademyHub /> : undefined}
          items={<PublicLearning />}
        />
      </AcademyVisitor>
    );
  return <SignedInLearning hub={hub} slug={slug} initialPath={initialPath} />;
}

function SignedInLearning({ hub, slug, initialPath }: { hub: boolean; slug?: string; initialPath?: string }) {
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
  return (
    <>
      <AcademyVisitor signedIn>
        <CatalogueTemplate
          {...academyCatalogue({ current: 'Learning', onLeave: action.retire })}
          featured={hub ? <AcademyHub /> : undefined}
          items={
            <div className="lt-stack">
              {slug ? (
                <LessonReaderStack
                  slug={slug}
                  initialPath={initialPath}
                  certId={certId}
                  chooseCertificate={chooseCertificate}
                  action={action}
                  onProgress={() => setProgressMade((n) => n + 1)}
                  progress={progressMade}
                />
              ) : (
                <>
                  <AcademyMyLearning />
                  <AcademyLearning initialPath={initialPath} certId={certId} chooseCertificate={chooseCertificate} action={action} />
                </>
              )}
              {action.feedback}
            </div>
          }
        />
      </AcademyVisitor>
      {action.dialog}
    </>
  );
}
