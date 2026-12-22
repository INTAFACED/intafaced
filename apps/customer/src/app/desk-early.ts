import { withChartEngine } from './desk-loader';
import { DESK_PATHS } from './desk-paths';

if (DESK_PATHS.has(location.pathname)) withChartEngine(() => import('../features/trade/screen/futures')).catch(() => {});
