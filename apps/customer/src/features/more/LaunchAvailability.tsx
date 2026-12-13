import { useState, type ReactNode } from 'react';
import { SectionTabs } from '@intafaced/ui/lit/templates';
import { SessionRetryPanel, SignInPanel } from '../../app/SignInPanel';
import { useSession } from '../session';
import { launchDepthCopy } from './launch-depth-copy';
import { LaunchCheck, LaunchJourney, LaunchParticipation } from './LaunchRooms';
import { LaunchCatalogue } from './LaunchCatalogue';
import { launchCatalogueCopy } from './launch-catalogue-copy';
import { LaunchRequirements } from './launch-requirements/LaunchRequirementsRoom';

export type LaunchTab = 'Catalogue' | 'Journey' | 'Check' | 'Requirements' | 'Participation';
const TABS: readonly LaunchTab[] = ['Catalogue', 'Journey', 'Check', 'Requirements', 'Participation'];
export function Launch({ orders = false, tab: first }: { orders?: boolean; tab?: LaunchTab }) {
  const [tab, setTab] = useState<LaunchTab>(first ?? (orders ? 'Participation' : 'Catalogue'));
  const { t } = launchDepthCopy.useCopy();
  const catalogue = launchCatalogueCopy.useCopy();
  const { userId, restoreFailed, retryRestore } = useSession();
  const signedOut = !userId && !restoreFailed;
  const priv = (section: ReactNode, returnTo: string) =>
    userId ? section : restoreFailed ? <SessionRetryPanel retry={retryRestore} /> : <SignInPanel returnTo={returnTo} />;
  return (
    <div className="lt-stack">
      <SectionTabs<LaunchTab>
        items={TABS.map((value) => ({
          value,
          label: {
            Catalogue: catalogue.t('tabCatalogue'),
            Journey: t('tabJourney'),
            Check: t('tabCheck'),
            Requirements: t('tabRequirements'),
            Participation: t('tabParticipation'),
          }[value],
        }))}
        value={tab}
        onChange={setTab}
        label={t('sections')}
      />
      {tab === 'Catalogue' ? (
        <>
          {signedOut ? <SignInPanel>{catalogue.t('signInBrowse')}</SignInPanel> : null}
          <LaunchCatalogue />
        </>
      ) : tab === 'Journey' ? (
        priv(<LaunchJourney onTab={setTab} />, '/launch/new')
      ) : tab === 'Check' ? (
        priv(<LaunchCheck />, '/launch/check')
      ) : tab === 'Participation' ? (
        priv(<LaunchParticipation />, '/uc/innovation/myorders')
      ) : (
        <LaunchRequirements orders={false} />
      )}
    </div>
  );
}
