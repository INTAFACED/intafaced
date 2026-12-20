export const loadMarketContext = () => import('./screen/PortfolioWorkspace').then((module) => ({ default: module.MarketContext }));
export const loadHomeAssetAmount = () => import('./screen/HomeStanding').then((module) => ({ default: module.HomeAssetAmount }));
