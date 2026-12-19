import { useMemo, useState } from 'react';
import { Key, Coin } from '@intafaced/ui/app';
import { useSession } from '../../../session';
import { createToolApi } from '../../tool-api';
import { buyCopy } from '../buy/copy';
import { typedDecimal } from '../kit-parts';
import { AmountEntry, PickRow, SheetBody, SheetFrame, SheetHead, SheetLine, SheetNotice, TradeTabs } from '../sheet-parts';
import { convertCopy } from './copy';
import { useConvertRoute } from './use-pairs';

export function RouteCard({ from, to }: { from: string; to: string }) {
  const { t } = convertCopy.useCopy();
  const bt = buyCopy.useCopy().t;
  const { api } = useSession();
  const tools = useMemo(() => createToolApi(api), [api]);
  const route = useConvertRoute(tools, from, to);
  const [amount, setAmount] = useState('');

  return (
    <SheetFrame testId="cvt-card" label={t('Convert')} marks={{ 'data-focus-sheet': 'v2-solid' }}>
      <SheetHead testId="cvt-card__head" title={bt('Trade')} />
      <TradeTabs chosen="convert" label={bt('Buy or sell')} words={{ buy: bt('Buy'), sell: bt('Sell'), convert: t('Convert') }} />
      <SheetBody>
        <div className="app-stack" data-testid="from-field">
          <div className="app-box lt-field">
            <ul className="app-rows app-route">
              <li>
                <PickRow lead={<Coin asset={from} />} sub={t('From')} name={from} />
              </li>
            </ul>
          </div>
          <div data-entry-role="entry-hero">
            <AmountEntry
              label={t('Amount to convert')}
              unit={from}
              value={amount}
              onChange={(raw) => {
                const next = typedDecimal(raw, 2);
                if (next !== null) setAmount(next);
              }}
            />
          </div>
        </div>
        <div className="app-stack" data-testid="to-field">
          <div className="app-box lt-field">
            <ul className="app-rows app-route">
              <li>
                <PickRow lead={<Coin asset={to} />} sub={t('To')} name={to} />
              </li>
            </ul>
          </div>
        </div>
        {route.status === 'loading' ? <SheetLine role="status">{t('Route checking', { from, to })}</SheetLine> : null}
        {route.status === 'refused' ? (
          <SheetNotice
            role="alert"
            testId="cvt-route-refused"
            marks={{ 'data-refusal': 'refused', 'data-code': route.code }}
            title={route.code === 'trade.convert_two_leg_unbuilt' ? t('Two leg title') : t('Route unlisted title')}
          >
            {route.code === 'trade.convert_two_leg_unbuilt' ? t('Two leg body', { from, to }) : t('Route unlisted body', { from, to })}
          </SheetNotice>
        ) : null}
        {route.status === 'unread' ? (
          <SheetNotice role="alert" marks={{ 'data-refusal': 'unreachable' }}>
            {t('Route unread', { from, to })}
          </SheetNotice>
        ) : null}
        <a className="app-link" href="/trade/convert" data-testid="cvt-route-other">
          {t('Choose other coins')}
        </a>
      </SheetBody>
      <div className="app-sheet__foot">
        <Key variant="lime" disabled>
          {t('Preview conversion')}
        </Key>
      </div>
    </SheetFrame>
  );
}
