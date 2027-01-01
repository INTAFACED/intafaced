/**
 * The wallets somebody can trade from: the one INTAFACED makes with them, and those their browser brings. It is made, kept and opened by the same code as on
 * today's pages. We never hold its key; the one time it is shown, it goes from its keeper to this page and nowhere else.
 */
import type { ProtocolEmbeddedWalletStatus } from '@intafaced/contracts/protocol-embedded-wallet';
import {
  createEmbeddedWalletApi,
  embeddedWalletClient,
  walletMaker,
  type ClientFailure,
  type WalletMade,
} from '../../../features/protocol/plain';
import { FIRST_WALLET_RDNS } from '../../../features/protocol/embedded-wallet/embedded-provider';
import type { ApiClient } from '../../../shared/api';
import type { Live } from '../../plug';
import type { Answer as Said, Person, PersonOrder, Wallets } from '../../plug/person';
import { walletNow } from '../services';
import { map, type Answer, type Get, type Store } from '../store';
import { isOurs, use, useOurs } from '../wallet';
import { done, mayHaveHappened, refused, secret, UNANSWERED } from './parts';

export type MadeBefore = ProtocolEmbeddedWalletStatus;
type Made = MadeBefore['wallet'];
export interface WalletsDeps {
  readonly api: () => ApiClient;
  readonly said: Store<Answer<MadeBefore>>;
  readAgain(): void;
  /** Connects the wallet that opens with their sign-in, as at the door. */
  settle(): Promise<void>;
  mine<T>(work: (get: Get) => Answer<T>): Live<T>;
}

/** So long the card waits for the exchange to know the new wallet. Later it is told at the first press that needs it. */
const SETTLE_MS = 8_000;
const NONE = 'No wallet can be made here right now.';
const NOT_MADE: Readonly<Record<string, string>> = {
  'wallet.embedded_provider_unset': NONE,
  'wallet.embedded_provider_unwired': NONE,
  'wallet.embedded_provider_down': 'Whoever keeps the wallets isn’t answering, so nothing was made. Try again in a moment.',
  'wallet.embedded_wallet_mismatch': 'What came back wasn’t yours, so it wasn’t taken. Try again.',
  'denied.region_blocked': 'A wallet of ours can’t be had where you are. Nothing was made.',
};
const LOST = 'No answer came, so it may have been made. Try again: we look for yours first, so you never get two.';
/** What a passkey or the keeper said to making one. */
const NO_KEY: Readonly<Record<ClientFailure, string>> = {
  passkey: 'Your passkey wasn’t made, so there is no wallet yet.',
  unsupported: 'This browser can’t use a passkey here. Nothing was made.',
  busy: 'Whoever keeps the wallets has too much to do right now. Nothing was made. Try again later.',
  down: 'Whoever keeps the wallets isn’t answering. Nothing was made. Try again in a moment.',
  refused: 'Your passkey wasn’t taken. Nothing was made.',
  spent: 'Nothing was made.',
  share_used: 'Nothing was made.',
  chain: 'Nothing was made.',
  in_doubt: 'Nothing was made.',
  twice: 'Nothing was made.',
  frozen: 'Your account is frozen. Nothing was made.',
  freeze_unread: 'We couldn’t check whether your account is frozen. Nothing was made. Try again in a moment.',
  sign_in_again: 'Nothing was made.',
  replaced: 'Nothing was made.',
  fee_rose: 'Nothing was made.',
  real_network: 'Nothing was made.',
  fee: 'Nothing was made.',
  not_as_shown: 'Nothing was made.',
  changed: 'Something changed since you pressed. Press again. Nothing was made.',
  off: 'Nothing was made.',
  over_day: 'Nothing was made.',
  limit_unread: 'Nothing was made.',
  other_passkey: 'Nothing was made.',
};
const NO_BACKUP: Readonly<Record<ClientFailure, string>> = {
  passkey:
    'Your passkey didn’t open it, so nothing changed. Take the device you made it on, or a passkey saved with your Apple or Google account.',
  unsupported: 'That can’t be done from this browser. Nothing changed.',
  busy: 'Whoever keeps your wallet has too much to do right now. Nothing changed. Try again later.',
  down: 'Whoever keeps your wallet isn’t answering. Nothing changed. Try again in a moment.',
  refused: 'Whoever keeps your wallet didn’t take that passkey. Nothing changed.',
  spent: 'Its key was shown once already. It isn’t shown a second time.',
  share_used: 'Nothing changed.',
  chain: 'Nothing changed.',
  in_doubt: 'Nothing changed.',
  twice: 'Nothing changed.',
  frozen: 'Your account is frozen, so your wallet gives nobody its key. Nothing changed.',
  freeze_unread: 'We couldn’t check whether your account is frozen. Nothing changed. Try again in a moment.',
  sign_in_again:
    'This goes only within ten minutes of signing in, so that nobody who finds your device open can do it. Sign out, sign in and press again. Nothing changed.',
  replaced: 'Nothing changed.',
  fee_rose: 'Nothing changed.',
  real_network: 'Nothing changed.',
  fee: 'Nothing changed.',
  not_as_shown: 'Nothing changed.',
  changed: 'Something changed since you pressed. Press again. Nothing changed.',
  off: 'You stopped payments, so your wallet gives nobody its key. “What can leave” turns them on again. Nothing changed.',
  over_day: 'Nothing changed.',
  limit_unread: 'We couldn’t check whether you stopped payments. Nothing changed. Try again in a moment.',
  other_passkey: 'That passkey doesn’t open your wallet. Nothing changed.',
};

const opensWith = (provider: NonNullable<MadeBefore['provider']>): 'passkey' | 'sign-in' => (provider.noPasskey ? 'sign-in' : 'passkey');
/** Who signs for it, or null when nothing here can. */
const clientOf = ({ provider, wallet }: MadeBefore, own: NonNullable<Made>, api: () => ApiClient) => {
  const { read, door, ticketFor } = createEmbeddedWalletApi(api());
  return provider?.id === own.provider ? embeddedWalletClient(provider, wallet, read, door, ticketFor) : null;
};

export function createWallets({ api, said, readAgain, settle, mine }: WalletsDeps): Pick<Person, 'wallets'> & {
  /** Null: this order isn't about a wallet. */
  order(order: PersonOrder): Promise<Said> | null;
} {
  /** One for the page: a passkey whose wallet wasn't made is taken again at the next try. */
  const make = walletMaker();
  /** Two presses are one wallet, one key and one question. */
  let running: Promise<Said> | null = null;

  const wallets = mine((get) =>
    map(get(said), (it): Wallets => {
      const { provider, wallet } = it;
      const { wallets: found, status, connected, address } = get(walletNow);
      const held = status === 'connected' ? connected?.provider : undefined;
      const client = provider && embeddedWalletClient(provider);
      return {
        made: wallet && {
          address: wallet.address,
          keptBy: provider && !provider.test && provider.id === wallet.provider ? provider.displayName : null,
          opens: provider ? opensWith(provider) : 'passkey',
          // A passkey is what gives either out, so a wallet without one has neither to give.
          backup:
            provider && !provider.noPasskey && clientOf(it, wallet, api)
              ? [
                  ...(provider.capabilities.recovery ? (['second passkey'] as const) : []),
                  ...(provider.capabilities.export ? (['key'] as const) : []),
                ]
              : [],
          backedUp: it.backedUpAt ? Date.parse(it.backedUpAt) : null,
          since: Date.parse(wallet.createdAt),
          left: it.signatures ? { more: it.signatures.left, ends: it.signatures.exits, again: Date.parse(it.signatures.again) } : null,
        },
        make: provider && client ? { opens: opensWith(provider) } : { no: NONE },
        ...(it.second ? { second: true as const } : {}),
        here: found.map((one) => ({
          id: one.info.uuid,
          name: one.info.name,
          // Neither of the two we made has a picture of its own: what they announce is an empty black square.
          picture: isOurs(one) || one.info.rdns === FIRST_WALLET_RDNS ? null : one.info.icon || null,
          ours: isOurs(one),
          used: one.provider === held,
        })),
        used: held ? address : null,
      };
    }),
  );

  const notMade = (answer: Exclude<WalletMade, { status: 'made' }>): Said => {
    if (answer.status === 'no_passkey') return refused('no_passkey', NO_KEY[answer.failure]);
    const { failure } = answer,
      code = failure.code ?? /^([a-z_]+\.[a-z_.]+):/.exec(failure.message)?.[1] ?? '';
    return refused('not_made', NOT_MADE[code] ?? (mayHaveHappened(failure) ? LOST : 'That didn’t go through. Nothing was made.'));
  };
  async function makeOne(): Promise<Said> {
    const answer = await make(createEmbeddedWalletApi(api()));
    if (answer.status !== 'made') return notMade(answer);
    readAgain();
    await useOurs();
    return done(answer.before ? 'You had one already. It is open.' : 'Your wallet is ready.');
  }
  async function makeSecond(): Promise<Said> {
    const answer = await createEmbeddedWalletApi(api()).createSecond();
    if (!answer.ok) return notMade({ status: 'refused', failure: answer, provider: null });
    readAgain();
    await Promise.race([settle(), new Promise((go) => setTimeout(go, SETTLE_MS))]);
    await useOurs(true);
    return done('Your new wallet is open, and you trade from it now.');
  }
  async function connect(id: string): Promise<Said> {
    const one = walletNow.read().wallets.find(({ info }) => info.uuid === id);
    if (!one) return refused('no_wallet', 'This browser doesn’t have that wallet any more.');
    const { name } = one.info,
      answer = await use(one);
    if (answer === 'used') return done(`You trade from ${name} now.`);
    return answer === 'declined'
      ? refused('wallet_declined', `You said no in ${name}. Nothing changed.`)
      : refused('wallet_silent', `${name} didn’t open. Unlock it, then try again.`);
  }
  async function backUp(way: 'key' | 'second passkey'): Promise<Said> {
    const now = said.read(),
      it = 'value' in now ? now.value : null,
      own = it?.wallet,
      client = it && own && !it.provider?.noPasskey ? clientOf(it, own, api) : null;
    if (!own || !client) return refused('no_backup', 'This wallet has no second way in to give out.');
    const not = ({ failure, nothingSent }: { failure: ClientFailure; nothingSent?: true }): Said =>
      failure === 'down' && !nothingSent ? UNANSWERED : refused('no_backup', NO_BACKUP[failure]);
    const kept = async (): Promise<string> => {
      const noted = await createEmbeddedWalletApi(api()).backedUp();
      readAgain();
      return noted.ok ? '' : ' We couldn’t note that it is done, so this page may still ask for it.';
    };
    if (way === 'key') {
      const answer = await client.exportKey(own.providerWalletId);
      return answer.ok ? done(`This is its key.${await kept()}`, [secret('Your wallet’s key', [answer.data.privateKey])]) : not(answer);
    }
    const answer = await client.addRecoveryPasskey(own.providerWalletId);
    return answer.ok ? done(`${answer.data.passkeys} passkeys open your wallet now.${await kept()}`) : not(answer);
  }

  const alone = (work: () => Promise<Said>): Promise<Said> =>
    (running ??= work()
      .catch(() => UNANSWERED)
      .finally(() => (running = null)));
  return {
    wallets,
    order(order) {
      if (order.do === 'make a wallet') return alone(order.second ? makeSecond : makeOne);
      if (order.do === 'back up the wallet') return alone(() => backUp(order.with));
      // Whoever changes their mind while one wallet still asks may press the next.
      return order.do === 'connect a wallet' ? connect(order.id).catch(() => UNANSWERED) : null;
    },
  };
}
