import { FlowTemplate } from '@intafaced/ui/lit/templates';
import { payCopy } from '../copy';
import { P2PTabs } from '../p2p-tabs';
import type { PersonalPayApi } from '../pay-api';
import { P2PEligibilityPanel } from '../personal/Eligibility';
import { OwnCompletion } from '../personal/CompletionRates';
import { Moves } from './Moves';
import { TradingProgramme } from './Programme';

export function AccessRoom({ pay, userId }: { pay: PersonalPayApi; userId: string | null }) {
  return (
    <FlowTemplate
      title={payCopy.t('personToPerson')}
      description={payCopy.t('externalPaymentLedgerEscrowAndARecorded')}
      section={<P2PTabs current="/p2p/access" />}
      state={{ kind: 'ready' }}
      step={
        <div className="lt-stack">
          <P2PEligibilityPanel pay={pay} userId={userId} />
          <Moves />
          <OwnCompletion pay={pay} userId={userId} />
          <TradingProgramme pay={pay} userId={userId} />
        </div>
      }
    />
  );
}
