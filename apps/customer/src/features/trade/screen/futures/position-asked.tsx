import { useState } from 'react';
import { Sheet } from '@intafaced/ui/lit/templates';
import { marketName } from '../../../../data';
import type { DeskAsk } from '../../../../shared/desk-ask';
import { parseAmount } from '../../../../shared/money';
import { uiCopy } from '../../../../shared/ui-copy';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { ReadProblem, useVenueAccount, useVenueActions } from '../../venue/VenueKit';
import { futuresVenueCopy } from './venue-copy';
import { CloseControl } from './VenueBlotter';
import { ProtectDialog } from './VenueProtect';
import { whereItRests } from './venue-protect-logic';

export type PositionAsk = Extract<DeskAsk, { kind: 'close' | 'stop' }>;

export function PositionAsked({
  ask,
  perps,
  status,
  owner,
  onClose,
}: {
  ask: PositionAsk;
  perps: readonly VenueMarket[];
  status: VenueUp;
  owner: string;
  onClose: () => void;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const { t: ui, languageFor } = uiCopy.useCopy();
  const account = useVenueAccount(owner, { positions: true });
  const { run } = useVenueActions(owner);
  const { data, failure } = account.positions;
  const now =
    data?.value.find((one) => one.symbol === ask.symbol && (ask.side ?? one.side) === one.side && parseAmount(one.size) > 0n) ?? null;
  const [found, setFound] = useState(now);
  if (!found && now) setFound(now);
  const position = found ?? now;
  const market = perps.find((one) => one.symbol === ask.symbol) ?? null;
  const venueName = status.venue.displayName;
  if (!position || (ask.kind === 'stop' && !market))
    return (
      <Sheet
        open
        title={marketName(ask.symbol)}
        onClose={onClose}
        closeLabel={ui('closeDialog')}
        closeLang={languageFor('closeDialog')}
        testId="venue-position-asked"
      >
        <ReadProblem failure={failure} venueName={venueName} />
        {failure && !data ? null : (
          <p className="lt-quiet" role="status">
            {position
              ? t('Close unlisted', { symbol: marketName(ask.symbol) })
              : data && !ask.side
                ? t('Close none', { symbol: marketName(ask.symbol) })
                : t(data ? 'Close gone' : 'Close reading')}
          </p>
        )}
      </Sheet>
    );
  if (ask.kind === 'stop')
    return (
      <ProtectDialog
        market={market!}
        position={now}
        side={ask.side}
        owner={owner}
        venueName={venueName}
        run={run}
        onClose={onClose}
        fills={account.fills.data?.value ?? null}
        resting={account.openOrders.data?.value ?? null}
        initialKind={whereItRests('stop_loss', 'mark', market!.triggerSources) === 'none' ? 'stop_market' : 'stop_loss'}
        initialTrigger={ask.price}
      />
    );
  return (
    <CloseControl
      position={position}
      figuresAsOf={data?.asOf ?? null}
      market={market}
      owner={owner}
      run={run}
      closeSlippageBps={status.closeSlippageBps ?? null}
      onDone={account.reload}
      asked={{ percent: ask.percent, onClose }}
    />
  );
}
