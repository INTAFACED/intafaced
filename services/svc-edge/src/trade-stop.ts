import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import type { KillSwitchState } from './kill-switch.js';
import type { EdgeS2s } from './s2s.js';

const PATH = '/internal/new-orders';
const LOOK_MS = 1_000;
const AGAIN_MS = 60_000;

/**
 * Tells svc-trade whether trading is switched off here: a strategy, a regular buy or an order in parts sends its orders without ever passing this door.
 * It is told within a second of the change, again until it has heard, and once a minute besides, because its database may be an older one put back.
 */
export class TradeStopTeller {
  private timer: NodeJS.Timeout | undefined;
  private heard: { readonly stopped: boolean; readonly at: number } | null = null;
  private telling = false;

  constructor(
    private readonly deps: {
      readonly tradeUrl: string;
      readonly s2s: EdgeS2s;
      readonly state: Pick<KillSwitchState, 'isKilled' | 'reasonFor'>;
      readonly warn: (err: unknown) => void;
      readonly fetchFn?: typeof fetch;
      readonly now?: () => number;
    },
  ) {}

  start(): void {
    this.timer = setInterval(() => void this.look(), LOOK_MS);
    this.timer.unref();
  }
  end(): void {
    clearInterval(this.timer);
  }

  async look(): Promise<void> {
    const now = (this.deps.now ?? Date.now)();
    const stopped = this.deps.state.isKilled('trade');
    if (this.telling || (this.heard?.stopped === stopped && now - this.heard.at < AGAIN_MS)) return;
    this.telling = true;
    try {
      const url = new URL(PATH, this.deps.tradeUrl);
      const body = JSON.stringify({
        stopped,
        reason: (this.deps.state.reasonFor('trade') || 'switched off at the public door').slice(0, 500),
      });
      const contentType = 'application/json';
      const signed = serviceCallSigner({
        service: 'svc-edge',
        audience: 'svc-trade',
        legacySecret: '',
        s2s: { ...this.deps.s2s, mode: 'keypair' },
      });
      const res = await (this.deps.fetchFn ?? fetch)(url, {
        method: 'POST',
        headers: { 'content-type': contentType, ...signed(body, { method: 'POST', url, contentType }) },
        body,
        signal: AbortSignal.timeout(3_000),
      });
      if (!res.ok) throw new Error(`svc-trade answered ${res.status}`);
      this.heard = { stopped, at: now };
    } catch (err) {
      this.deps.warn(err);
    } finally {
      this.telling = false;
    }
  }
}
