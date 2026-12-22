import { createRoot } from 'react-dom/client';
import { createEngine } from '../../src/next/live/engine';
import { BareOrders } from './BareOrders';

// The bare page the proofs drive. It is a test's page and no room of the app: plain controls on the new front's engine.
const engine = createEngine();
engine.start();
createRoot(document.getElementById('root')!).render(<BareOrders engine={engine} />);
