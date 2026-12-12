import { Icon, Panel, Row } from '@intafaced/ui/app';
import { useResource } from '../../../shared/resource';
import type { PersonalPayApi } from '../pay-api';
import { boardCopy } from '../p2p-board/board-copy';

const LEVEL = { 'tier.basic': 'levelBasic', 'tier.full': 'levelFull', 'tier.institutional': 'levelInstitutional' } as const;

export function Verification({ pay, userId }: { pay: PersonalPayApi; userId: string | null }) {
  const { t } = boardCopy.useCopy();
  const { resource } = useResource((signal) => pay.eligibility(signal), `pay:p2p-eligibility:${userId}`);
  const check = resource.status === 'ready' ? resource.data.checks.find((one) => one.id === 'verification') : undefined;
  const level = check?.state === 'met' ? LEVEL[check.reason as keyof typeof LEVEL] : undefined;
  const word = level ? t(level) : check?.state === 'not_met' ? t('levelNeeded') : resource.status === 'loading' ? '' : t('levelUnread');
  return (
    <Panel label={t('verification')}>
      <Row
        size="one"
        href="/p2p/access"
        testId="p2p-verification"
        lead={<Icon name="people" small />}
        name={t('verification')}
        trailing={<span className="app-label app-t2">{word}</span>}
        chevron
      />
    </Panel>
  );
}
