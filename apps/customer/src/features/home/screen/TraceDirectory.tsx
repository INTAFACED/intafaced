import { useState, type ReactNode } from 'react';
import { usePreferences } from '../../../shared/preferences';
import { useSession } from '../../session';
import { PortfolioWorkspace, type PortfolioView } from './PortfolioWorkspace';
import { StandingScope, useLaunchVenue, ConnectCard, useHomeStart } from './HomeStanding';
import { useHomePortfolio, moneyUnitOf, useMarketCatalogue } from './deps';
import '@intafaced/ui/app/parts-home.css';

type Directory = { children: ReactNode; heading: ReactNode; tools: ReactNode };

export default function TraceDirectory(props: Directory) {
  const { userId } = useSession();
  return userId ? <Account {...props} /> : <DirectoryBody {...props} launch={null} />;
}
function Account(props: Directory) {
  const launch = useLaunchVenue();
  return (
    <StandingScope status={launch}>
      <DirectoryBody {...props} launch={launch} />
    </StandingScope>
  );
}
function DirectoryBody({ children, heading, tools, launch }: Directory & { launch: ReturnType<typeof useLaunchVenue> }) {
  const { displayCurrency, hideBalances } = usePreferences();
  const { userId } = useSession();
  const bank = useHomePortfolio(moneyUnitOf(displayCurrency));
  const { source, markets, tickers } = useMarketCatalogue();
  const [view, setView] = useState<PortfolioView>('exposure');
  const start = useHomeStart();
  return (
    <PortfolioWorkspace
      directory={children}
      view={view}
      setView={setView}
      figure={heading}
      hidden={hideBalances || !userId}
      portfolio={userId ? bank : { status: 'loading' }}
      launch={launch}
      source={source}
      markets={markets}
      tickers={tickers}
      ranges={null}
      chart={null}
      actions={tools}
      balances={null}
      panels={null}
      connect={start.connect ? <ConnectCard /> : null}
    />
  );
}
