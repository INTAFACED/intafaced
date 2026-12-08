import { preloadPanelBodies } from '../frame/PanelBody';
import { preloadAlertsPanel } from '../DeskAlerts';
import { preloadSettingsDialogs } from '../DeskSettings';

// The perp desk's parts that load when first drawn (frame/PanelBody.tsx) or opened (the settings dialogs, the alerts
// panel) are loaded before a test draws the desk: these tests read a drawn part, not its loading.
await Promise.all([preloadPanelBodies(), preloadAlertsPanel(), preloadSettingsDialogs()]);

export { flatFrame } from '../../futures/flat-frame.test-util';
