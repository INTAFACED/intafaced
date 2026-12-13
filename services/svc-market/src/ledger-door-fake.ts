import { fakeLedgerDoor as sharedFakeLedgerDoor, type DoorCall } from '@intafaced/ledger-client/testing/ledger-door';
import { verifyServiceHeaders } from '@intafaced/contracts/service-auth';
import type { MemoryLedger } from '@intafaced/ledger-client';

export type { DoorCall };

export function fakeLedgerDoor(ledger: MemoryLedger, secret: string, calls: DoorCall[] = []): typeof fetch {
  return sharedFakeLedgerDoor(ledger, secret, verifyServiceHeaders, calls);
}
