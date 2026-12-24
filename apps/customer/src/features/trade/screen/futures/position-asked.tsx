import { useRef, useState } from 'react';
import { Sheet } from '@intafaced/ui/lit/templates';
import { marketName } from '../../../../data';
import type { DeskAsk } from '../../../../shared/desk-ask';
import { parseAmount } from '../../../../shared/money';
import { useWhenSet } from '../../../../shared/outside';
import { uiCopy } from '../../../../shared/ui-copy';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { useKeyboardRest } from '../../venue/keyboard-start';
import { saidBy } from '../../venue/last-said';
import type { WaitInReview } from '../../venue/waited-order';
import { ReadProblem, useVenueAccount, useVenueActions } from '../../venue/VenueKit';
import { futuresVenueCopy } from './venue-copy';
import { endLostClosesOfGone } from './closes-asked';
import { CloseControl } from './VenueBlotter';
import { ProtectDialog } from './VenueProtect';
import { BreakevenTyped, FlipTyped } from './typed-exits';
import { stopKindOn } from './venue-protect-logic';
import { PracticeMark } from '../../../../shared/PracticeMark';

export type PositionAsk = Extract<DeskAsk, { kind: 'close' | 'stop' | 'breakeven' | 'flip' }>;

export function PositionAsked({
  ask,
  perps,
  status,
  owner,
  waited,
  onClose,
}: {
  ask: PositionAsk;
  perps: readonly VenueMarket[];
  status: VenueUp;
  owner: string;
  /** The waiting order this comes from. */
  waited?: WaitInReview | undefined;
  onClose: () => void;
}) {
  const { t } = futuresVenueCopy.useCopy();
  const { t: ui, languageFor } = uiCopy.useCopy();
  const account = useVenueAccount(owner, { positions: true });
  const { run } = useVenueActions(owner);
  const { failure } = account.positions;
  const { data, old } = saidBy(account.positions);
  const now =
    data?.value.find((one) => one.symbol === ask.symbol && (ask.side ?? one.side) === one.side && parseAmount(one.size) > 0n) ?? null;
  const [found, setFound] = useState(now);
  if (!found && now) setFound(now);
  useWhenSet(account.positions.data, (read) => endLostClosesOfGone(owner, read));
  const position = found ?? now;
  const listed = perps.find((one) => one.symbol === ask.symbol) ?? null;
  const known = useRef(listed);
  if (listed) known.current = listed;
  /** A market that leaves the list for a moment stays here without its price, so that what was asked is not opened a second time. */
  const market = listed ?? (known.current && { ...known.current, mark: { known: false as const } });
  const venueName = status.venue.displayName;
  const rest = useKeyboardRest();
  if (!position || (ask.kind !== 'close' && !market))
    return (
      <Sheet
        open
        title={marketName(ask.symbol)}
        mark={<PracticeMark />}
        onClose={onClose}
        closeLabel={ui('closeDialog')}
        closeLang={languageFor('closeDialog')}
        testId="venue-position-asked"
      >
        <section className="lt-stack" {...rest}>
          <ReadProblem failure={failure} venueName={venueName} retry={account.positions.reload} />
          {failure && !data ? null : (
            <p className="lt-quiet" role="status">
              {position
                ? t('Close unlisted', { symbol: marketName(ask.symbol) })
                : data && !ask.side
                  ? t('Close none', { symbol: marketName(ask.symbol) })
                  : t(data ? 'Close gone' : 'Close reading')}
            </p>
          )}
        </section>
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
        waited={waited}
        onClose={onClose}
        fills={account.fills.data?.value ?? null}
        resting={account.openOrders.data?.value ?? null}
        initialKind={stopKindOn(market!)}
        initialTrigger={ask.price}
        beside={ask.beside}
      />
    );
  if (ask.kind === 'breakeven')
    return (
      <BreakevenTyped
        symbol={ask.symbol}
        closes={ask.closes}
        markets={perps}
        owner={owner}
        run={run}
        closeSlippageBps={status.closeSlippageBps ?? null}
        onDone={account.reload}
        onClose={onClose}
      />
    );
  if (ask.kind === 'flip')
    return (
      <FlipTyped
        position={position}
        live={data?.value.find((one) => one.symbol === ask.symbol && parseAmount(one.size) > 0n) ?? null}
        market={market!}
        status={status}
        owner={owner}
        run={run}
        fills={account.fills.data?.value ?? null}
        resting={account.openOrders.data?.value ?? null}
        onDone={account.reload}
        onClose={onClose}
      />
    );
  return (
    <CloseControl
      position={position}
      old={old}
      figuresAsOf={data?.asOf ?? null}
      market={listed}
      owner={owner}
      run={run}
      closeSlippageBps={status.closeSlippageBps ?? null}
      onDone={account.reload}
      asked={{ ...(ask.size === undefined ? { percent: ask.percent, held: ask.held ?? null } : { coins: ask.size }), waited, onClose }}
    />
  );
}
