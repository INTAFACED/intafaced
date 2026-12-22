import type { ReactNode } from 'react';
import { WalletBar, useVenueAccount } from '../venue/VenueKit';
import { RecordsFrame } from '../screen/records/RecordsFrame';
import { VenueRecords } from '../screen/records/VenueRecords';
import { DailyLossRule } from './DailyLossParts';
import { LossCooldownRule } from './CooldownParts';
import { TradeLimitRule } from './TradeLimitParts';
import { useCoolDown, useDailyLoss, useTradeLimit, type CoolDownView, type DailyLossView, type TradeLimitView } from './daily-loss-source';
import { RulesCloses, RulesConnect, RulesHow, RulesStrip, RulesWeek } from './RulesPanes';
import { rulesRecordsCopy } from './rules-records-copy';

export default function RulesRecords({ off }: { off: ReactNode }) {
  return (
    <VenueRecords room="rules" off={off}>
      {({ owner }) => (owner ? <Owned owner={owner} /> : <Unowned />)}
    </VenueRecords>
  );
}

function Side({ children }: { children?: ReactNode }) {
  return (
    <div className="rec-side">
      {children}
      <RulesHow />
      <div className="rec-wallet">
        <WalletBar />
      </div>
    </div>
  );
}

function Unowned() {
  const { t } = rulesRecordsCopy.useCopy();
  return (
    <RecordsFrame room="rules" sub={t('sub')} side={<Side />}>
      <RulesConnect />
    </RecordsFrame>
  );
}

const ready = <V,>(l: { status: string; data?: V }): V | null => (l.status === 'ready' && l.data !== undefined ? l.data : null);

function Owned({ owner }: { owner: string }) {
  const { t } = rulesRecordsCopy.useCopy();
  const daily = ready<DailyLossView>(useDailyLoss(owner));
  const cool = ready<CoolDownView>(useCoolDown(owner));
  const limit = ready<TradeLimitView>(useTradeLimit(owner));
  const account = useVenueAccount(owner);
  const since = daily?.today?.since ?? new Date(new Date().setUTCHours(0, 0, 0, 0)).toISOString();
  return (
    <RecordsFrame
      room="rules"
      sub={t('sub')}
      side={
        <Side>
          <RulesCloses
            fills={account.fills.data?.value ?? null}
            since={since}
            cap={daily?.active?.limit ?? null}
            asset={daily?.asset ?? ''}
          />
        </Side>
      }
    >
      <RulesStrip daily={daily} cool={cool} limit={limit} />
      <div className="rec-rules">
        <div className="rec-rule">
          <DailyLossRule owner={owner} />
        </div>
        <div className="rec-rule">
          <LossCooldownRule owner={owner} />
        </div>
        <div className="rec-rule">
          <TradeLimitRule owner={owner} />
        </div>
      </div>
      <RulesWeek fills={account.fills.data?.value ?? null} cap={daily?.active?.limit ?? null} asset={daily?.asset ?? ''} />
    </RecordsFrame>
  );
}
