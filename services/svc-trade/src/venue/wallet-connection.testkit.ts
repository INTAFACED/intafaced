import { UserVenueDoorError } from './user-venue-door.js';

/** In-memory model of svc-protocol's venue-wallet connection + sanctions check. */
export class MemoryWalletConnectionGate {
  readonly connected = new Map<string, Set<string>>();
  readonly sanctioned = new Set<string>();
  readonly expired = new Set<string>();
  sanctionsUnset = false;
  down = false;
  /** Each owner's post-quantum account, by lowercase owner (J-wallet-27 #3). */
  readonly pqAccounts = new Map<string, string>();

  connect(userId: string, owner: string) {
    const addr = owner.toLowerCase();
    const set = this.connected.get(userId) ?? new Set<string>();
    set.add(addr);
    this.connected.set(userId, set);
    this.expired.delete(`${userId}:${addr}`);
  }

  disconnect(userId: string, owner: string) {
    this.connected.get(userId)?.delete(owner.toLowerCase());
  }

  async assertLive(userId: string, owner: string): Promise<void> {
    if (this.down) {
      throw new UserVenueDoorError(
        'the wallet connection and sanctions check could not be completed just now, so nothing was prepared or sent',
        'trade.wallet_connection_unavailable',
        503,
      );
    }
    const addr = owner.toLowerCase();
    if (this.sanctionsUnset) {
      throw new UserVenueDoorError(
        'The wallet sanctions list is not set, so no wallet can be screened or connected. Nothing was connected.',
        'trade.wallet_sanctions_unset',
        412,
      );
    }
    if (this.sanctioned.has(addr)) {
      throw new UserVenueDoorError(
        'This wallet is on the sanctions list, so it cannot be connected or used. Nothing was connected.',
        'trade.wallet_sanctioned',
        403,
      );
    }
    if (!this.connected.get(userId)?.has(addr)) {
      throw new UserVenueDoorError('This wallet is not connected to your account. Connect it first.', 'trade.wallet_connection_none', 412);
    }
    if (this.expired.has(`${userId}:${addr}`)) {
      throw new UserVenueDoorError(
        'This wallet’s connection has expired. Sign again in the wallet to connect it before any signed action.',
        'trade.wallet_connection_expired',
        412,
      );
    }
  }

  async screenAddress(address: string): Promise<void> {
    if (this.down) {
      throw new UserVenueDoorError(
        'the wallet connection and sanctions check could not be completed just now, so nothing was prepared or sent',
        'trade.wallet_connection_unavailable',
        503,
      );
    }
    if (this.sanctionsUnset) {
      throw new UserVenueDoorError(
        'The wallet sanctions list is not set, so no wallet can be screened or connected. Nothing was connected.',
        'trade.wallet_sanctions_unset',
        412,
      );
    }
    if (this.sanctioned.has(address.toLowerCase())) {
      throw new UserVenueDoorError(
        'This wallet is on the sanctions list, so it cannot be connected or used. Nothing was connected.',
        'trade.wallet_sanctioned',
        403,
      );
    }
  }

  async ownPqAccount(owner: string): Promise<string | null> {
    if (this.down) {
      throw new UserVenueDoorError(
        'the wallet connection and sanctions check could not be completed just now, so nothing was prepared or sent',
        'trade.wallet_connection_unavailable',
        503,
      );
    }
    return this.pqAccounts.get(owner.toLowerCase()) ?? null;
  }
}
