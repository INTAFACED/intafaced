import { createEngine } from '../live/engine';
import { BareOrders } from './BareOrders';

const engine = createEngine();
engine.start();

export function Bare() {
  return (
    <main className="bare">
      <h1>INTAFACED, the bare front</h1>
      <BareOrders engine={engine} />
    </main>
  );
}
