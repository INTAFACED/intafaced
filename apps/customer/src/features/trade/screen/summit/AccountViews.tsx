import { displayAmount } from '../../../../shared/money';
import type { VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import { priceAtTick } from '../../venue/own-step';
import { usePreferences } from '../../../../shared/preferences';
import { LastSaidLine } from '../../venue/LastSaidLine';
import { saidBy } from '../../venue/last-said';
import { useVenueAccount } from '../../venue/VenueKit';
import { usePublicStep } from '../../venue/public-reads';
import { AtMark } from '../futures/at-mark';
import { perpsCopy } from '../perps/copy';
import { linkCopy } from '../perps/link-copy';
import { usePanelRows } from '../perps/panel-market';
import { Button } from '@intafaced/ui/lit';
import { guardsNow } from '../futures/exit-figures';
import { SignInLink } from '../futures/NextStep';
import { pnlCopy } from '../perps/pnl-copy';
import { deskName } from '../../venue/desk-name';

export function AccountViews({ owner, stops, markets }: { owner: string | null; stops: boolean; markets: readonly VenueMarket[] }) {
  const { t } = perpsCopy.useCopy();
  const { hideBalances } = usePreferences();
  const signIn = pnlCopy.useCopy().t;
  const step = usePublicStep();
  if (hideBalances) return <p className="lt-note">{t('Figures hidden')}</p>;
  if (!owner || step !== null)
    return (
      <div className="lt-stack-tight" data-waits="">
        <p className="lt-note">{t(`${stops ? 'Exits' : 'Exposure'} ${step === 'sign-in' ? 'signed out' : 'no wallet'}`)}</p>
        {step === 'sign-in' ? <SignInLink tone="secondary">{signIn('Sign in')}</SignInLink> : null}
      </div>
    );
  return <Figures owner={owner} stops={stops} markets={markets} />;
}

function PickRow({ symbol, children }: { symbol: string; children: React.ReactNode }) {
  const { t } = linkCopy.useCopy();
  const pick = usePanelRows()?.pick;
  if (!pick)
    return (
      <tr>
        <td>{deskName(symbol)}</td>
        {children}
      </tr>
    );
  return (
    <tr className="pd-pick-row" data-symbol={symbol} onClick={() => pick(symbol)}>
      <td>
        <Button tone="bare" aria-label={t('Pick market row', { symbol: deskName(symbol) })}>
          {deskName(symbol)}
        </Button>
      </td>
      {children}
    </tr>
  );
}

function Figures({ owner, stops, markets }: { owner: string; stops: boolean; markets: readonly VenueMarket[] }) {
  const { t } = perpsCopy.useCopy();
  const account = useVenueAccount(owner, { positions: true });
  const positions = saidBy(account.positions);
  const openOrders = saidBy(account.openOrders);
  const read = stops ? openOrders : positions;
  if (!read.data) return <p className="lt-note">{t(stops ? 'Orders unavailable' : 'Positions unavailable')}</p>;
  return (
    <>
      {stops ? <Exits orders={openOrders.data?.value ?? []} /> : <Exposure held={positions.data?.value ?? []} markets={markets} />}
      {read.quiet ? <LastSaidLine of={read.data} /> : null}
    </>
  );
}

function Exits({ orders }: { orders: readonly VenueOrder[] }) {
  const { t } = perpsCopy.useCopy();
  const exits = orders.filter((o) => o.reduceOnly && guardsNow(o));
  if (!exits.length) return <p className="lt-note">{t('No waiting exits')}</p>;
  return (
    <table className="sm-figures">
      <thead>
        <tr>
          <th>{t('Contract name')}</th>
          <th>{t('Trigger kind')}</th>
          <th>{t('Remaining size')}</th>
          <th>{t('Trigger price')}</th>
        </tr>
      </thead>
      <tbody>
        {exits.map((o, i) => (
          <PickRow key={i} symbol={o.symbol}>
            <td>{o.trigger!.role.replaceAll('_', ' ')}</td>
            <td>{displayAmount(o.remaining)}</td>
            <td>{displayAmount(o.trigger!.price)}</td>
          </PickRow>
        ))}
      </tbody>
    </table>
  );
}

function Exposure({ held, markets }: { held: readonly VenuePosition[]; markets: readonly VenueMarket[] }) {
  const { t } = perpsCopy.useCopy();
  if (!held.length) return <p className="lt-note">{t('No active positions')}</p>;
  return (
    <table className="sm-figures">
      <thead>
        <tr>
          <th>{t('Contract name')}</th>
          <th>{t('Position side')}</th>
          <th>{t('Open size')}</th>
          <th>{t('Position mark')}</th>
        </tr>
      </thead>
      <tbody>
        {held.map((p, i) => (
          <PickRow key={i} symbol={p.symbol}>
            <td>{t(p.side === 'long' ? 'Long' : 'Short')}</td>
            <td>{displayAmount(p.size)}</td>
            <td>
              <AtMark position={p}>{(at) => priceAtTick(at.markPrice, markets.find((m) => m.symbol === p.symbol)?.tickSize)}</AtMark>
            </td>
          </PickRow>
        ))}
      </tbody>
    </table>
  );
}
