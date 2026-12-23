import { useMemo } from 'react';
import { Col, Grid, Icon, Key, Panel, Row, Rows, useAppProduct, type IconName } from '@intafaced/ui/app';
import { DESK_PATH } from '../../../app/way-in';
import { APP_LINKS } from '../../../app/app-links';
import { AppScope } from '../../../shared/app-system';
import { WayInNote } from '../../public';
import { isHiddenPath, useMarketCatalogue } from './deps';
import { HomeMarkets } from './HomeMarkets';
import { listings, whatsMoving, withPerpetuals } from './select';
import { visitorHomeCopy } from './visitor-home-copy';
import '@intafaced/ui/app/parts-home.css';
import '@intafaced/ui/app/parts-wayin.css';

const SIGN_IN = `/login?redirect=${encodeURIComponent(DESK_PATH)}`;
const PLACES = [
  { href: APP_LINKS.trade, icon: 'trade', name: 'markets', sub: 'marketsSub' },
  { href: '/trade/buy', icon: 'money', name: 'buy', sub: 'buySub' },
  { href: '/trade/convert', icon: 'swap', name: 'convert', sub: 'convertSub' },
  { href: DESK_PATH, icon: 'desk', name: 'desk', sub: 'deskSub' },
  { href: '/learn', icon: 'book', name: 'learn', sub: 'learnSub' },
  { href: '/help', icon: 'help', name: 'help', sub: 'helpSub' },
] as const satisfies readonly { href: string; icon: IconName; name: string; sub: string }[];

function Places() {
  const { t } = visitorHomeCopy.useCopy();
  return (
    <Rows label={t('places')}>
      {PLACES.filter(({ href }) => !isHiddenPath(href)).map(({ href, icon, name, sub }) => (
        <li key={href}>
          <Row lead={<Icon name={icon} small />} name={t(name)} sub={t(sub)} href={href} chevron />
        </li>
      ))}
    </Rows>
  );
}

function Moving() {
  const { source, markets, perpetuals, tickers } = useMarketCatalogue();
  const moving = useMemo(() => {
    const spot = markets.status === 'ready' ? listings(markets.data) : [];
    const perps = perpetuals.status === 'ready' ? perpetuals.data.filter((market) => market.orderable) : [];
    return whatsMoving(withPerpetuals(spot, perps), tickers.status === 'ready' ? tickers.data : undefined, 8);
  }, [markets, perpetuals, tickers]);
  return (
    <HomeMarkets
      source={source}
      moving={moving}
      signedIn={false}
      tall
      tickers={tickers}
      loading={markets.status === 'loading' || (markets.status === 'ready' && tickers.status === 'loading')}
      broken={markets.status === 'error' || markets.status === 'refused'}
      retry={markets.status === 'error' ? markets.retry : undefined}
    />
  );
}

/** External: Home for someone who isn't signed in: live public prices, and the way to every room that needs no account. */
export default function VisitorHome() {
  const { t } = visitorHomeCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  if (desktop)
    return (
      <WayInNote
        title={t('title')}
        sub={t('sub')}
        room="visitor-home"
        keys={[
          { label: t('signIn'), href: SIGN_IN },
          { label: t('allMarkets'), href: APP_LINKS.trade },
        ]}
      >
        <p>{t('intro')}</p>
        <Places />
      </WayInNote>
    );
  return (
    <div className="hm-app" data-testid="visitor-home">
      <AppScope>
        <h1 data-sr-only="">{t('title')}</h1>
        <Grid>
          <Col span={12} stack>
            <Panel title={t('sub')}>
              <div className="app-panel__body">
                <p>{t('intro')}</p>
                <Key variant="lime" href={SIGN_IN}>
                  {t('signIn')}
                </Key>
              </div>
            </Panel>
          </Col>
          <Col span={12} stack>
            <Moving />
          </Col>
          <Col span={12} stack>
            <Panel title={t('places')}>
              <Places />
            </Panel>
          </Col>
        </Grid>
      </AppScope>
    </div>
  );
}
