/** Saved scans that our service watches, also with the app closed. */
import type { ScanAsk } from '@intafaced/contracts/scan-rules';
import type { Live, MarketId, Refused, Time } from '../plug';

export interface WatchedScan {
  id: string;
  /** The saved scan it was made from. It is watched as it was asked then. */
  scanId: string;
  name: string;
  ask: ScanAsk;
  /** Its conditions in words. */
  says: string;
  paused: boolean;
  /** Why it can't tell anything right now. */
  why: string | null;
  /** The last message, and the markets that had newly matched. */
  rang: { at: Time; markets: readonly MarketId[] } | null;
}
export interface ScanAlerts extends Live<readonly WatchedScan[]> {
  /** Tells the person when a market newly matches. The same scan again is watched as it is asked now. */
  start(scan: { id: string; name: string; ask: ScanAsk }): Promise<{ words: string } | Refused>;
  pause(id: string, paused: boolean): Promise<{ id: string } | Refused>;
  remove(id: string): Promise<{ id: string } | Refused>;
}
