import { preloadPanelBodies } from '../frame/PanelBody';

// The perp desk's panel bodies that load when first drawn (frame/PanelBody.tsx) are loaded before a test draws the desk:
// these tests read a drawn panel, not its loading.
await preloadPanelBodies();

export { flatFrame } from '../../futures/flat-frame.test-util';
