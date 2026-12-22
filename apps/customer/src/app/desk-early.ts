import { loadDesk } from './desk-loader';
import { DESK_PATHS } from './desk-paths';

if (DESK_PATHS.has(location.pathname)) loadDesk().catch(() => {});
