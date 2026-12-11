import { useSession } from '../features/session/session';
import { accountMenuCopy } from './account-menu-copy';

export function ProfileChip() {
  const { profiles } = useSession();
  const copy = accountMenuCopy.useCopy();
  if (!profiles.business) return null;
  return (
    <a className="tb-profile-chip" href="/pay/merchant" aria-label={copy.t('chipLabel')} data-testid="profile-chip">
      {copy.t('chip', { name: profiles.business.name })}
    </a>
  );
}
