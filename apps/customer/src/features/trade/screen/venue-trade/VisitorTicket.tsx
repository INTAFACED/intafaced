import { Key, Pane } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/visitor.css';
import { DESK_PATH } from '../../../../app/way-in';
import { marketName, type MarketRow } from '../../../../data';
import { deskCopy } from '../desk/copy';
import { hasSimpleForm } from '../markets/select';
import { signInHref } from '../sheet-parts';
import { visitorCopy } from './visitor-copy';

/** Where the ticket stands for somebody without an account: what they can do now, and the sign-in that trading needs. */
export function VisitorTicket({ market }: { market: MarketRow }) {
  const { t } = deskCopy.useCopy();
  const v = visitorCopy.useCopy().t;
  const coin = marketName(market.base);
  const perp = market.symbol.endsWith('-PERP');
  return (
    <Pane title={t('Visitor market title', { coin })} testId="visitor-ticket">
      <div className="vm-gate">
        <p>{v(perp ? 'Futures place' : 'Ticket place')}</p>
        <Key variant="lime" href={signInHref()}>
          {t('Visitor market action')}
        </Key>
        {perp ? (
          <a className="app-link" href={`${DESK_PATH}/${encodeURIComponent(market.symbol)}`}>
            {v('Open market', { market: marketName(market.symbol) })}
          </a>
        ) : hasSimpleForm(market) ? (
          <a className="app-link" href={`/trade/buy?asset=${encodeURIComponent(market.base)}`}>
            {v('Price it', { coin })}
          </a>
        ) : null}
      </div>
    </Pane>
  );
}
