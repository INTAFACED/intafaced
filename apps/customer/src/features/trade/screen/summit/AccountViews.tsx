import { displayAmount } from '../../../../shared/money';
import { usePreferences } from '../../../../shared/preferences';
import { useVenueAccount } from '../../venue/VenueKit';
import { useUnverified } from '../../venue/public-reads';
import { perpsCopy } from '../perps/copy';

// Display only the venue's actual figures and open triggers. A listed exit
// order is not a guarantee of coverage, execution or fill price.
export function AccountViews({ owner, stops }: { owner: string | null; stops: boolean }) {
  const { t } = perpsCopy.useCopy();
  const { hideBalances } = usePreferences();
  const unverified = useUnverified();
  if (hideBalances || !owner || unverified) return <p className="lt-note">{t(hideBalances ? 'Figures hidden' : 'Account unavailable')}</p>;
  return <Figures owner={owner} stops={stops} />;
}
function Figures({ owner, stops }: { owner: string; stops: boolean }) {
  const { t } = perpsCopy.useCopy();
  const { positions, openOrders } = useVenueAccount(owner, { positions: true });
  if (stops) {
    if (openOrders.failure || !openOrders.data) return <p className="lt-note">{t('Orders unavailable')}</p>;
    const exits = openOrders.data.value.filter((o) => o.reduceOnly && o.trigger?.state === 'waiting');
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
            <tr key={i}>
              <td>{o.symbol}</td>
              <td>{o.trigger!.role.replaceAll('_', ' ')}</td>
              <td>{displayAmount(o.remaining)}</td>
              <td>{displayAmount(o.trigger!.price)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }
  if (positions.failure || !positions.data) return <p className="lt-note">{t('Positions unavailable')}</p>;
  if (!positions.data.value.length) return <p className="lt-note">{t('No active positions')}</p>;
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
        {positions.data.value.map((p, i) => (
          <tr key={i}>
            <td>{p.symbol}</td>
            <td>{t(p.side === 'long' ? 'Long' : 'Short')}</td>
            <td>{displayAmount(p.size)}</td>
            <td>{displayAmount(p.markPrice)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
