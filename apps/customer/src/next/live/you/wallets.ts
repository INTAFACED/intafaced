/**
 * The wallets somebody can trade from: the one INTAFACED makes with them, and those their browser brings. It is made, kept and opened by the same code as on
 * today's pages. We never hold its key; the one time it is shown, it goes from its keeper to this page and nowhere else.
 */
import type { ProtocolEmbeddedWalletBackedUp, ProtocolEmbeddedWalletStatus } from '@intafaced/contracts/protocol-embedded-wallet';
import {
  createEmbeddedWalletApi,
  embeddedWalletClient,
  walletMaker,
  type ClientFailure,
  type WalletMade,
} from '../../../features/protocol/plain';
import type {
  IdentityEmbeddedWalletKept,
  WalletRecovery,
  WalletRecoveryRefusal,
} from '@intafaced/contracts/identity-embedded-wallet-procedures';
import {
  IDENTITY_EMBEDDED_WALLET_RECOVERY_START,
  IDENTITY_EMBEDDED_WALLET_RECOVERY_STOP,
} from '@intafaced/contracts/identity-embedded-wallet-procedures';
import { onWalletLeaving } from '../../../features/protocol/embedded-wallet/leaving';
import type { BackIn, WayBackIn } from '../../../features/protocol/embedded-wallet/owner-ways';
import { FIRST_WALLET_RDNS } from '../../../features/protocol/embedded-wallet/embedded-provider';
import type { ApiClient } from '../../../shared/api';
import type { Known, Live } from '../../plug';
import type { Answer as Said, Person, PersonOrder, Wallets, WayBack } from '../../plug/person';
import { cell } from '../cell';
import { walletNow } from '../services';
import { has, map, type Answer, type Get, type Store } from '../store';
import { isOurs, use, useOurs } from '../wallet';
import { done, failed, mayHaveHappened, refused, secret, UNANSWERED, type Failed } from './parts';
import type { Own } from './reads';

export type MadeBefore = ProtocolEmbeddedWalletStatus;
type Made = MadeBefore['wallet'];
export interface WalletsDeps {
  readonly api: () => ApiClient;
  readonly said: Store<Answer<MadeBefore>>;
  readAgain(): void;
  /** Connects the wallet that opens with their sign-in, as at the door. */
  settle(): Promise<void>;
  mine<T>(work: (get: Get) => Answer<T>): Live<T>;
  /** Who opens it at its provider, and whether somebody asked for a way back in. Only a wallet that opens with a passkey has either. */
  readonly kept: Own<IdentityEmbeddedWalletKept>;
  readonly back: Own<{ recovery: WalletRecovery | null }>;
  readonly picking: Store<Known<boolean>>;
}

/** So long the card waits for the exchange to know the new wallet. Later it is told at the first press that needs it. */
const SETTLE_MS = 8_000;
const PROVIDER_DOWN = 'Wallet provider unavailable. No wallet was created. Try again later.';
const NONE = 'Wallet creation is unavailable.';
const NOT_MADE: Readonly<Record<string, string>> = {
  'wallet.embedded_provider_unset': NONE,
  'wallet.embedded_provider_unwired': NONE,
  'wallet.embedded_provider_down': PROVIDER_DOWN,
  'wallet.embedded_wallet_mismatch': 'Wallet mismatch. No wallet was connected. Try again.',
  'denied.region_blocked': 'Wallet creation is unavailable in your region.',
};
const LOST = 'Your wallet may have been created. Try again to check for an existing wallet first.';
/** What a passkey or the keeper said to making one. */
const NOT_CREATED = 'No wallet was created.';
const NO_KEY: Readonly<Record<ClientFailure, string>> = {
  passkey: 'Passkey setup failed. No wallet was created. Try again.',
  unsupported: 'This browser can’t use a passkey here. No wallet was created.',
  no_passkeys: 'This app can’t use passkeys. Open INTAFACED in your browser to create your wallet. No wallet was created.',
  busy: 'Wallet provider busy. No wallet was created. Try again later.',
  down: PROVIDER_DOWN,
  refused: 'Passkey rejected. No wallet was created.',
  spent: NOT_CREATED,
  share_used: NOT_CREATED,
  chain: NOT_CREATED,
  in_doubt: 'Passkey setup unconfirmed. No wallet was created. Try again.',
  twice: NOT_CREATED,
  frozen: 'Your account is frozen. No wallet was created.',
  freeze_unread: 'We couldn’t check whether your account is frozen. No wallet was created. Try again in a moment.',
  sign_in_again: NOT_CREATED,
  replaced: NOT_CREATED,
  fee_rose: NOT_CREATED,
  real_network: NOT_CREATED,
  fee: NOT_CREATED,
  not_as_shown: NOT_CREATED,
  changed: 'Something changed since you pressed. Press again. No wallet was created.',
  off: NOT_CREATED,
  stopped: NOT_CREATED,
  over_day: NOT_CREATED,
  limit_unread: NOT_CREATED,
  other_passkey: NOT_CREATED,
  passkey_here: NOT_CREATED,
};
const NO_BACKUP: Readonly<Record<ClientFailure, string>> = {
  passkey:
    'Your passkey didn’t open it. Nothing changed. Use the device you created it on, or a passkey synced with your Apple or Google account.',
  unsupported: 'That can’t be done from this browser. Nothing changed.',
  no_passkeys: 'This app can’t use passkeys. Open INTAFACED in your browser to do this. Nothing changed.',
  busy: 'Wallet provider busy. Nothing changed. Try again later.',
  down: 'Wallet provider not responding. Nothing changed. Try again in a moment.',
  refused: 'Wallet provider rejected that passkey. Nothing changed.',
  spent: 'The key was already shown once. It can’t be shown again.',
  share_used: 'Nothing changed.',
  chain: 'Nothing changed.',
  in_doubt: 'Nothing changed.',
  twice: 'Nothing changed.',
  frozen: 'Your account is frozen, so the wallet’s key can’t be exported. Nothing changed.',
  freeze_unread: 'We couldn’t check whether your account is frozen. Nothing changed. Try again in a moment.',
  sign_in_again:
    'This works only within ten minutes of signing in, to protect an unlocked device. Sign out, sign in and press again. Nothing changed.',
  replaced: 'Nothing changed.',
  fee_rose: 'Nothing changed.',
  real_network: 'Nothing changed.',
  fee: 'Nothing changed.',
  not_as_shown: 'Nothing changed.',
  changed: 'Something changed since you pressed. Press again. Nothing changed.',
  off: 'You stopped payments, so the wallet’s key can’t be exported. Turn them on again in “What can leave”. Nothing changed.',
  over_day: 'Nothing changed.',
  stopped: 'Nothing changed.',
  limit_unread: 'We couldn’t check whether you stopped payments. Nothing changed. Try again in a moment.',
  other_passkey: 'That passkey doesn’t open your wallet. Nothing changed.',
  passkey_here: 'This device already opens your wallet. Use another device or a security key. Nothing changed.',
};
const NOTHING_RUNS = 'The request for a new passkey has ended. Nothing changed.';
const NO_WAY_BACK: Readonly<Record<WalletRecoveryRefusal, string>> = {
  'identity.wallet_recovery_unset': 'Wallet recovery by email isn’t available here yet.',
  'identity.wallet_recovery_no_wallet': 'Your account has no wallet with a passkey.',
  'identity.wallet_recovery_no_mail': 'Email recovery wasn’t turned on for this wallet while you had its passkey, so no code can open it.',
  'identity.wallet_recovery_frozen': 'Your account is frozen or locked. Unfreeze it first.',
  'identity.wallet_recovery_too_many': 'Too many requests. Try again tomorrow.',
  'identity.wallet_recovery_waits': 'The waiting period isn’t over yet.',
  'identity.wallet_recovery_over': NOTHING_RUNS,
  'identity.wallet_recovery_code': 'That code didn’t match or has expired. Use the newest one.',
  'identity.wallet_recovery_down': 'Wallet provider not responding. Try again in a moment.',
};
const notBack = (failure: Failed, field?: 'code'): Said => {
  const words = NO_WAY_BACK[(failure.code ?? '') as WalletRecoveryRefusal];
  return words ? refused('no_way_back', words, field ? { field } : {}) : failed(failure);
};
const TOOK_LONG = 'Timed out. Request a new code.';
const NO_NEW_PASSKEY = 'Code accepted, but no new passkey was created. Press “Make the passkey” within ten minutes.';

/** What opens it once this device is lost. Every screen asks it here. */
export function outlives({ provider, ways }: MadeBefore): NonNullable<Wallets['made']>['outlives'] {
  if (provider?.noPasskey) return 'sign-in';
  if (!ways) return 'unknown';
  if (ways.passkeys.length > 1) return 'second passkey';
  if (ways.passkeys.some((one) => one.synced === true)) return 'copied passkey';
  if (ways.mail) return 'mail';
  if (ways.key) return 'key';
  return ways.passkeys.some((one) => one.synced === false) ? 'nothing' : 'unknown';
}
/** How far this page is on the way back in. What opens it stays with the part that holds it. */
type Here = { readonly step: 'code' | 'passkey' | 'earlier'; readonly sentTo: string | null } | null;
const wayBackOf = ({ since, dueAt, isDue, endsAt }: WalletRecovery, here: Here): WayBack => ({
  asked: Date.parse(since),
  due: Date.parse(dueAt),
  ends: Date.parse(endsAt),
  step: here?.step ?? (isDue ? 'due' : 'waits'),
  sentTo: here?.sentTo ?? null,
});

const opensWith = (provider: NonNullable<MadeBefore['provider']>): 'passkey' | 'sign-in' => (provider.noPasskey ? 'sign-in' : 'passkey');
/** Who signs for it, or null when nothing here can. */
const clientOf = ({ provider, wallet }: MadeBefore, own: NonNullable<Made>, api: () => ApiClient) => {
  const { read, door, ticketFor } = createEmbeddedWalletApi(api());
  return provider?.id === own.provider ? embeddedWalletClient(provider, wallet, read, door, ticketFor) : null;
};

export function createWallets({ api, said, readAgain, settle, mine, kept, back, picking }: WalletsDeps): Pick<Person, 'wallets'> & {
  /** Null: this order isn't about a wallet. */
  order(order: PersonOrder): Promise<Said> | null;
} {
  /** One for the page: a passkey whose wallet wasn't made is taken again at the next try. */
  const make = walletMaker();
  /** Two presses are one wallet, one key and one question. */
  let running: Promise<Said> | null = null;

  const here = cell<Here>({ is: 'known', value: null, at: 0 });
  const stands = (now: Here): void => here.set({ is: 'known', value: now, at: Date.now() });
  onWalletLeaving(() => stands(null));
  /** Of a wallet at the provider we pay. What stands for it where only test money is mails nobody. */
  const ownersOf = (get: Get, { provider }: MadeBefore): Pick<NonNullable<Wallets['made']>, 'mail' | 'back'> => {
    if (!provider || provider.noPasskey || provider.test) return {};
    const running = get(back.now),
      step = get(here),
      open = get(picking),
      at = 'value' in open && open.value ? get(kept.now) : null;
    return {
      ...(has(running) ? { back: running.value.recovery && wayBackOf(running.value.recovery, 'value' in step ? step.value : null) } : {}),
      ...(at && has(at)
        ? {
            mail: at.value.wallet?.mail
              ? { on: at.value.wallet.mail }
              : at.value.wallet && at.value.offers
                ? { to: at.value.offers.mail, waitSeconds: at.value.offers.waitSeconds }
                : null,
          }
        : {}),
    };
  };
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
          outlives: outlives(it),
          ...ownersOf(get, it),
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
    return refused('not_made', NOT_MADE[code] ?? (mayHaveHappened(failure) ? LOST : 'That didn’t go through. No wallet was created.'));
  };
  async function makeOne(): Promise<Said> {
    const answer = await make(createEmbeddedWalletApi(api()));
    if (answer.status !== 'made') return notMade(answer);
    readAgain();
    await useOurs();
    return done(answer.before ? 'Existing wallet opened.' : 'Your wallet is ready.');
  }
  async function makeSecond(): Promise<Said> {
    const answer = await createEmbeddedWalletApi(api()).createSecond();
    if (!answer.ok) return notMade({ status: 'refused', failure: answer, provider: null });
    readAgain();
    await Promise.race([settle(), new Promise((go) => setTimeout(go, SETTLE_MS))]);
    await useOurs(true);
    return done('Your new wallet is connected for trading.');
  }
  async function connect(id: string): Promise<Said> {
    const one = walletNow.read().wallets.find(({ info }) => info.uuid === id);
    if (!one) return refused('no_wallet', 'That wallet is no longer in this browser.');
    const { name } = one.info,
      answer = await use(one);
    if (answer === 'used') return done(`You trade from ${name} now.`);
    return answer === 'declined'
      ? refused('wallet_declined', `Rejected in ${name}. Nothing changed.`)
      : refused('wallet_silent', `${name} didn’t open. Unlock it, then try again.`);
  }
  /** Notes what opens it from now on, and reads all of it again. What to say beside the rest when that didn't go. */
  const noted = async (what: ProtocolEmbeddedWalletBackedUp): Promise<string> => {
    const answer = await createEmbeddedWalletApi(api()).backedUp(what);
    readAgain();
    kept.again();
    return answer.ok ? '' : ' We couldn’t save that this is done, so this page may ask again.';
  };
  async function backUp(way: Extract<PersonOrder, { do: 'back up the wallet' }>['with']): Promise<Said> {
    const now = said.read(),
      it = 'value' in now ? now.value : null,
      own = it?.wallet,
      client = it && own && !it.provider?.noPasskey ? clientOf(it, own, api) : null;
    if (!own || !client) return refused('no_backup', 'This wallet has no exportable key.');
    const not = ({ failure, nothingSent }: { failure: ClientFailure; nothingSent?: true }): Said =>
      failure === 'down' && !nothingSent ? UNANSWERED : refused('no_backup', NO_BACKUP[failure]);
    if (way === 'key') {
      const answer = await client.exportKey(own.providerWalletId);
      return answer.ok
        ? done(`This is its key.${await noted({ with: 'key' })}`, [secret('Your wallet’s key', [answer.data.privateKey])])
        : not(answer);
    }
    if (way === 'second passkey') {
      const answer = await client.addRecoveryPasskey(own.providerWalletId);
      if (!answer.ok) return not(answer);
      const { passkeys, added } = answer.data;
      return done(`${passkeys} passkeys open your wallet now.${added ? await noted({ with: 'passkey', ...added }) : ''}`);
    }
    const open = kept.now.read(),
      to = has(open) ? open.value.offers?.mail : undefined;
    if (!client.letMailIn || (way === 'mail' && !to)) return refused('no_backup', NO_WAY_BACK['identity.wallet_recovery_unset']);
    const answer = await client.letMailIn(own.providerWalletId, way === 'mail' ? to! : null);
    if (!answer.ok) return not(answer);
    const note = await noted({ with: 'mail', on: answer.data.on });
    return done(way === 'mail' ? `A code to ${to} lets you back in after a wait.${note}` : `Email recovery is off for your wallet.${note}`);
  }

  /** Made once it is asked for: it holds what a code opened, for a few minutes and for this page alone. */
  let way: Promise<WayBackIn> | null = null;
  const wayIn = (): Promise<WayBackIn> =>
    (way ??= import('../../../features/protocol/embedded-wallet/owner-ways').then(
      ({ wayBackIn }) => wayBackIn({ call: (...asked: Parameters<ApiClient['call']>) => api().call(...asked) } as Pick<ApiClient, 'call'>),
      (err: unknown) => {
        way = null;
        throw err;
      },
    ));
  async function getBack(order: Extract<PersonOrder, { do: 'get back into the wallet' }>): Promise<Said> {
    if (order.step === 'ask') {
      const answer = await api().call(IDENTITY_EMBEDDED_WALLET_RECOVERY_START, undefined);
      back.again();
      return answer.ok ? done('The waiting period has started. We notified all your devices.') : notBack(answer);
    }
    if (order.step === 'stop') {
      const answer = await api().call(IDENTITY_EMBEDDED_WALLET_RECOVERY_STOP, undefined);
      stands(null);
      back.again();
      if (!answer.ok) return failed(answer);
      // It is over, but what its code gave can't be taken back from here.
      if (answer.data.opened)
        return refused(
          'stopped_late',
          'Stopped too late: its code was used already, so a new passkey may open your wallet. Not you? Move its balance to another wallet now and change your password.',
        );
      return done(
        answer.data.stopped
          ? 'Stopped. No new passkey opens your wallet. If you didn’t request it, someone can sign in as you. Change your password now.'
          : NOTHING_RUNS,
      );
    }
    const holds = await wayIn();
    if (order.step === 'send the code') {
      const answer = await holds.sendCode();
      back.again();
      if (!answer.ok) return notBack(answer);
      stands({ step: 'code', sentTo: answer.data.sentTo });
      return done(`Code sent to ${answer.data.sentTo}.`);
    }
    if (order.step === 'use the code' && !order.code.trim()) return refused('no_code', 'Type the code from the mail.', { field: 'code' });
    const now: BackIn = await (order.step === 'use the code' ? holds.open(order.code.trim().replace(/\s/g, '')) : holds.finish());
    if (now.is === 'no') return notBack(now.failure, 'code');
    if (now.is !== 'in') {
      stands(now.is === 'passkey' ? { step: 'passkey', sentTo: null } : null);
      return refused('not_back', now.is === 'passkey' ? NO_NEW_PASSKEY : TOOK_LONG);
    }
    const gone = now.earlier === 'gone';
    stands(gone ? null : { step: 'earlier', sentTo: null });
    back.again();
    const note = await noted({ with: gone ? 'new passkey' : 'passkey', ...now.passkey });
    await useOurs();
    return done(
      `Your wallet opens with your new passkey. ${gone ? 'Earlier ones no longer open it.' : 'We couldn’t see whether an earlier one still does.'}${note}`,
    );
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
      // Stopping waits for nothing, not even for another press of this page.
      if (order.do === 'get back into the wallet')
        return order.step === 'stop' ? getBack(order).catch(() => UNANSWERED) : alone(() => getBack(order));
      // Whoever changes their mind while one wallet still asks may press the next.
      return order.do === 'connect a wallet' ? connect(order.id).catch(() => UNANSWERED) : null;
    },
  };
}
