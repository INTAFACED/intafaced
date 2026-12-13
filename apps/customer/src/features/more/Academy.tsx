import { useSession } from '../session';
import { Tabs } from '../../shared/ui';
import { t as copyText } from './copy';
import { useAcademyAction } from './academy-action';
import { AcademyPublic } from './AcademyPublic';
import { CertificateVerifyPage } from './AcademyCertificates';
import { AcademyAssignment } from './AcademyAssignment';
import { AcademyDiscussionPage, AcademyDiscussionThread } from './AcademyDiscussion';
import { AcademyCourseConversation } from './AcademyCourseMessages';
import { AcademyInboxRoom } from './academy-inbox/AcademyInboxRoom';
import { academySectionRedirect, academyTabHref, academyTabs, type AcademyRoute } from './academy-lms';
import { navigate } from '../../app/location';
import { useWhenSet } from '../../shared/outside';

export function AcademyRoom({ pathname, search, route }: { pathname: string; search: string; route: AcademyRoute }) {
  const redirect = academySectionRedirect(pathname, search);
  useWhenSet(redirect || null, (to) => navigate(to, true));
  const { userId } = useSession();
  if (redirect) return null;
  if (route.kind === 'verify') return <CertificateVerifyPage code={route.code} />;
  if (!userId) return <AcademyPublic route={route} />;
  return <Academy route={route} />;
}

function Academy({ route }: { route: AcademyRoute }) {
  const action = useAcademyAction();
  const tab =
    route.kind === 'tab'
      ? route.tab
      : route.kind === 'reader' || route.kind === 'course' || route.kind === 'assignment'
        ? 'Learning'
        : route.kind === 'programme'
          ? 'Programmes'
          : route.kind === 'discussion' || route.kind === 'messages'
            ? 'Rooms'
            : '';
  if (route.kind === 'messages' && !route.conversationId) return <AcademyInboxRoom />;
  return (
    <div className="lt-stack">
      <Tabs
        items={academyTabs.map(([name]) => name)}
        labels={{
          Learning: copyText('academy.learning'),
          Certificates: copyText('academy.certificates'),
          Rooms: copyText('academy.rooms'),
          Videos: copyText('academy.videos'),
          Programmes: copyText('academy.programmes'),
        }}
        value={tab}
        onChange={(next) => {
          action.retire();
          const target = academyTabs.find(([name]) => name === next);
          if (target && (next !== tab || route.kind !== 'tab')) navigate(academyTabHref(target[0]));
        }}
        label={copyText('academy.academy.sections')}
      />
      {route.kind === 'assignment' ? (
        <AcademyAssignment key={route.itemId} slug={route.slug ?? ''} itemId={route.itemId ?? ''} />
      ) : route.kind === 'discussion' ? (
        route.postId ? (
          <AcademyDiscussionThread key={route.postId} courseSlug={route.courseSlug} postId={route.postId} />
        ) : (
          <AcademyDiscussionPage key={route.courseSlug} courseSlug={route.courseSlug} />
        )
      ) : route.kind === 'messages' ? (
        route.conversationId ? (
          <AcademyCourseConversation key={route.conversationId} conversationId={route.conversationId} />
        ) : null
      ) : null}
      {action.feedback}
      {action.dialog}
    </div>
  );
}
