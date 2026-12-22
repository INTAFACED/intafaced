import { useState } from 'react';
import { Sheet } from '@intafaced/ui/lit/templates';
import { marketName } from '../../../../data';
import type { DeskAsk } from '../../../../shared/desk-ask';
import { parseAmount } from '../../../../shared/money';
import { uiCopy } from '../../../../shared/ui-copy';
import type { VenueMarket, VenuePosition, VenueUp } from '../../venue-api';
import { saidBy } from '../../venue/last-said';
import { ReadProblem, useVenueAccount, useVenueActions } from '../../venue/VenueKit';
import { closeWorstPrice } from './close-prices';
import { CloseAllAsked } from './CloseAllAsked';
import { StepsAsked } from './StepsAsked';
import { futuresVenueCopy } from './venue-copy';
import { CloseControl } from './VenueBlotter';
import { ProtectDialog, ReverseDialog } from './VenueProtect';
import { stopKindOn } from './venue-protect-logic';

export type PositionAsk = Extract<DeskAsk, { kind: 'close' | 'stop' | 'steps' | 'close-all' }>;

type OneAsk =
  | Extract<DeskAsk, { kind: 'close' }>
  | { readonly kind: 'stop' | 'target'; readonly symbol: string; readonly side?: 'long' | 'short'; readonly price?: string }
  | { readonly kind: 'flip'; readonly symbol: string; readonly side?: 'long' | 'short' };

interface Place {
  readonly perps: readonly VenueMarket[];
  readonly status: VenueUp;
  readonly owner: string;
  readonly onClose: () => void;
}

function oneOf(ask: PositionAsk): OneAsk | null {
  if (ask.kind === 'close' || ask.kind === 'stop') return ask;
  if (ask.kind === 'close-all' || ask.steps.length !== 1) return null;
  const { symbol, side } = ask;
  const step = ask.steps[0]!;
  if (step.do === 'close') return { kind: 'close', symbol, side, percent: step.percent };
  if (step.do === 'flip') return { kind: 'flip', symbol, side };
  return step.at === 'entry' ? null : { kind: step.do, symbol, side, price: step.at };
}

export function PositionAsked({ ask, ...place }: Place & { readonly ask: PositionAsk }) {
  const one = oneOf(ask);
  if (one) return <OneAsked ask={one} {...place} />;
  if (ask.kind === 'close-all') return <CloseAllAsked ask={ask} {...place} />;
  const market = place.perps.find((perp) => perp.symbol === ask.symbol);
  if (ask.kind !== 'steps') return null;
  return market ? <StepsAsked ask={ask} market={market} {...place} /> : <Unlisted symbol={ask.symbol} onClose={place.onClose} />;
}

function Unlisted({ symbol, onClose }: { symbol: string; onClose: () => void }) {
  const { t } = futuresVenueCopy.useCopy();
  const { t: ui, languageFor } = uiCopy.useCopy();
  return (
    <Sheet
      open
      title={marketName(symbol)}
      onClose={onClose}
      closeLabel={ui('closeDialog')}
      closeLang={languageFor('closeDialog')}
      testId="venue-position-asked"
    >
      <p className="lt-quiet" role="status">
        {t('Close unlisted', { symbol: marketName(symbol) })}
      </p>
    </Sheet>
  );
}

function OneAsked({ ask, perps, status, owner, onClose }: Place & { readonly ask: OneAsk }) {
  const { t } = futuresVenueCopy.useCopy();
  const { t: ui, languageFor } = uiCopy.useCopy();
  const account = useVenueAccount(owner, { positions: true });
  const { run } = useVenueActions(owner);
  const [bare, setBare] = useState<VenuePosition | null>(null);
  const { failure } = account.positions;
  const { data, old } = saidBy(account.positions);
  const live = data?.value.find((one) => one.symbol === ask.symbol && parseAmount(one.size) > 0n) ?? null;
  const now = live && (ask.side ?? live.side) === live.side ? live : null;
  const [found, setFound] = useState(now);
  if (!found && now) setFound(now);
  const position = found ?? now;
  const market = perps.find((one) => one.symbol === ask.symbol) ?? null;
  const venueName = status.venue.displayName;
  if (!position || (ask.kind !== 'close' && !market))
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
  if (ask.kind === 'close')
    return (
      <CloseControl
        position={position}
        old={old}
        figuresAsOf={data?.asOf ?? null}
        market={market}
        owner={owner}
        run={run}
        closeSlippageBps={status.closeSlippageBps ?? null}
        onDone={account.reload}
        asked={{ percent: ask.percent, onClose }}
      />
    );
  if (ask.kind === 'flip' && !bare)
    return (
      <ReverseDialog
        snapshot={position}
        live={live}
        market={market!}
        owner={owner}
        run={run}
        together={status.reversesTogether ?? (status.ordersPerAction ?? 1) >= 2}
        worstPrice={(at) => closeWorstPrice(at, market!.tickSize, status.closeSlippageBps ?? null)}
        onDone={account.reload}
        onClose={onClose}
        onSetStop={setBare}
      />
    );
  const exit = ask.kind === 'flip' ? null : ask;
  return (
    <ProtectDialog
      market={market!}
      position={bare ? live : now}
      side={bare?.side ?? ask.side ?? position.side}
      owner={owner}
      venueName={venueName}
      run={run}
      onClose={onClose}
      fills={account.fills.data?.value ?? null}
      resting={account.openOrders.data?.value ?? null}
      initialKind={exit?.kind === 'target' ? 'take_profit' : stopKindOn(market!)}
      initialTrigger={exit?.price}
    />
  );
}
