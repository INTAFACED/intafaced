import { withChartEngine } from './desk-loader';
import { ARRIVAL_PATHS, DESK_PATHS } from './desk-paths';

if (DESK_PATHS.has(location.pathname) || ARRIVAL_PATHS.has(location.pathname))
  withChartEngine(() => import('../features/trade/screen/futures')).catch(() => {});
