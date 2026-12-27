import { EventEmitter } from 'node:events';
import type http from 'node:http';
import { isHex, keccak256, toHex } from 'viem';
import { privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import type { PreparedVenueAction, UserVenueAccount, VenueIntent, VenueSignature } from '@intafaced/venue-contracts';
import { seedTestVenue, type TestVenueSimulator } from '@intafaced/venue-sim';
import { recoverInThread, type RecoverSigner } from './signer-recovery.js';

/** The test venue server's own handler asked without a socket: the same paths, headers, texts and refusals. */
export function askDirectly(server: http.Server): typeof fetch {
  return (input, init) =>
    new Promise((resolve, reject) => {
      const signal = init?.signal;
      if (signal?.aborted) return reject(signal.reason);
      signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
      const { pathname, search } = new URL(String(input instanceof Request ? input.url : input));
      const req = Object.assign(new EventEmitter(), {
        method: init?.method ?? 'GET',
        url: pathname + search,
        headers: init?.headers ?? {},
      });
      let head: ResponseInit = {};
      const res = {
        writableEnded: false,
        writeHead: (status: number, headers: Record<string, string>) => (head = { status, headers }),
        end(text?: string) {
          res.writableEnded = true;
          resolve(new Response(text ?? null, head));
        },
      };
      if (!server.emit('request', req, res)) return reject(new Error('nothing answers at the TEST venue'));
      if (typeof init?.body === 'string') req.emit('data', Buffer.from(init.body));
      req.emit('end');
    });
}

/** What a test's own wallets signed here is known to be theirs. Every other signature, and every changed one, is recovered as in the service. */
export class SignedHere {
  private readonly signers = new Map<string, string>();

  readonly recover: RecoverSigner = async (hash, signature) =>
    this.signers.get(`${hash} ${signature}`) ?? (await recoverInThread(hash, signature));

  /** The digest is what a wallet signs for the typed data; the door and the venue each work it out again from that data. */
  async sign(by: PrivateKeyAccount, { digest }: Pick<PreparedVenueAction, 'digest'>): Promise<VenueSignature> {
    if (!isHex(digest)) throw new Error(`no digest to sign: ${digest}`);
    const signature = await by.sign({ hash: digest });
    const signedBy = by.address.toLowerCase();
    this.signers.set(`${digest} ${signature}`, signedBy);
    return { digest, signature, signedBy };
  }
}

/** Puts an order or a setting that a test only stands on at the venue, unsigned; what the test itself is about stays signed. */
export function applyUnsigned(sim: TestVenueSimulator, account: UserVenueAccount, intent: VenueIntent) {
  const outcome = sim.testApplyUnsigned(account, { role: 'owner', address: account.owner }, intent);
  if (!outcome.definite || !outcome.accepted) throw new Error(`the TEST venue refused ${intent.kind}: ${JSON.stringify(outcome)}`);
  return outcome;
}

const MAKERS = new Map<string, string>();
function makerOf(name: string): string {
  const known = MAKERS.get(name);
  if (known) return known;
  const owner = privateKeyToAccount(keccak256(toHex(`intafaced TEST venue maker ${name}`))).address.toLowerCase();
  MAKERS.set(name, owner);
  return owner;
}

/** The makers' resting orders only stand in the book for a test to trade against, so they go in unsigned. */
export const seedTestVenueUnsigned = (sim: TestVenueSimulator) =>
  seedTestVenue(sim, {
    act: async (venue, name, intent) => {
      applyUnsigned(venue, { venueId: venue.venue.id, owner: makerOf(name), subAccount: null }, intent);
    },
  });
