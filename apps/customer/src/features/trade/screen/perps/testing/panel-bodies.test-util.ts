import { preloadPanelBodies } from '../frame/PanelBody';
import { preloadAlertsPanel } from '../DeskAlerts';
import { preloadSettingsDialogs } from '../DeskSettings';

await Promise.all([preloadPanelBodies(), preloadAlertsPanel(), preloadSettingsDialogs()]);

export { flatFrame } from '../../futures/flat-frame.test-util';
