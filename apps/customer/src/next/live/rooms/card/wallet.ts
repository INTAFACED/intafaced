import { TEST_NETWORKS, WALLET_CARD_CHANGE, WALLET_CARD_READ, walletCardSchema } from '@intafaced/personal-pay-contract';
import { WALLET_CARD_SLOT, cardTermsTypedData, payOnceAddress, walletCardAddress, walletCardId } from '@intafaced/personal-pay-vault';
import { getAddress, parseUnits, type Hex } from 'viem';
import type { WalletCard, WalletCardView } from '../../../plug/rooms/card.ts';
import type { CheckoutDeps } from '../checkout-deps.ts';
import type { RoomDeps } from '../index.ts';

export type CardDeps = CheckoutDeps & Pick<RoomDeps, 'sign'>;

export function byOwner(deps: CheckoutDeps) {
  const user = deps.userId.read();
  const wallet = deps.address.read();
  if (!user || !wallet) throw new Error('Open your wallet first.');
  return () => {
    if (deps.userId.read() !== user || deps.address.read() !== wallet) throw new Error('The account changed. Open Card again.');
    return getAddress(wallet);
  };
}

export function checkCard(view: WalletCardView, wallet: string) {
  const owner = getAddress(wallet);
  const guard = walletCardAddress(payOnceAddress(getAddress(view.token)));
  if (
    !TEST_NETWORKS[view.chainId] ||
    owner !== getAddress(view.owner) ||
    guard !== getAddress(view.guard) ||
    walletCardId(owner, WALLET_CARD_SLOT) !== view.cardId
  )
    throw new Error('The open wallet and this card don’t match.');
  return { owner, guard, chainId: view.chainId };
}

export async function readWalletCard(deps: CheckoutDeps): Promise<WalletCardView> {
  const check = byOwner(deps);
  const answer = await deps.api().scopedRest('people-pay', WALLET_CARD_READ.path, walletCardSchema, { method: 'GET' });
  if (!answer.ok) throw new Error('Can’t read this wallet card. Try again in a moment.');
  checkCard(answer.data, check());
  return answer.data;
}

type Words = {
  domain: { chainId: number; name: string; version: string; verifyingContract: string };
  types: Readonly<Record<string, readonly { name: string; type: string }[]>>;
  primaryType: string;
  message: Record<string, unknown>;
};

/** `why`: what stands in the way of this one, asked only after the wallet didn’t sign. Null: nothing that is known. */
export async function cardSignature(
  deps: CardDeps,
  check: ReturnType<typeof byOwner>,
  words: Words,
  why?: () => Promise<string | null>,
): Promise<Hex> {
  const types = Object.fromEntries(Object.entries(words.types).map(([name, fields]) => [name, [...fields]]));
  const answer = await deps.sign({ kind: 'typedData', typedData: { ...words, types } }, words.domain.chainId, check());
  check();
  if (answer.status === 'rejected') throw new Error('Declined in your wallet.');
  if (answer.status !== 'signed') throw new Error((await why?.()) ?? 'Your wallet couldn’t sign.');
  if (!/^0x[0-9a-f]{130}$/i.test(answer.signature)) throw new Error('Your wallet couldn’t sign.');
  return answer.signature as Hex;
}

export async function changeWalletCard(deps: CardDeps, view: WalletCardView, settings: Parameters<WalletCard['change']>[1]) {
  const check = byOwner(deps);
  const { owner, guard, chainId } = checkCard(view, check());
  const result = await deps.alone(owner.toLowerCase(), async () => {
    const stop = settings.frozen && view.current?.frozen === false;
    async function submit(retry: boolean): Promise<WalletCardView> {
      let latest = await readWalletCard(deps);
      // A limit change may have gone to the network in the instant before Freeze. Follow it
      // to its first block and freeze that version. Never repeat an unanswered submission.
      if (retry) {
        for (let i = 0; latest.pending && i < 5; i++) {
          await new Promise<void>((done) => setTimeout(done, 800));
          check();
          latest = await readWalletCard(deps);
        }
        if (latest.current?.frozen) return latest;
      }
      check();
      if (
        (latest.pending && !stop) ||
        latest.cardId !== view.cardId ||
        latest.guard !== view.guard ||
        latest.chainId !== view.chainId ||
        (stop ? !latest.current || latest.current.frozen : latest.current?.version !== view.current?.version)
      )
        throw new Error('Your card changed. Check its limits again.');
      const version = latest.current?.version ?? '0';
      const deadline = BigInt(latest.time) + 240n;
      // A new limit may have landed while Freeze was being pressed. Stop that version,
      // preserving the settings now on the card rather than undoing the change.
      const { perPayment, perDay } = stop && latest.current ? latest.current : settings;
      const { frozen } = settings;
      if (![perPayment, perDay].every((v) => /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/.test(v))) throw new Error('Check the limits.');
      const terms = {
        owner,
        signer: owner,
        slot: WALLET_CARD_SLOT,
        version: BigInt(version),
        deadline,
        frozen,
        perPayment: parseUnits(perPayment, 6),
        perDay: parseUnits(perDay, 6),
      };
      const signature = await cardSignature(deps, check, cardTermsTypedData({ chainId, guard }, terms));
      check();
      const answer = await deps.api().scopedRest('people-pay', WALLET_CARD_CHANGE.path, walletCardSchema, {
        method: 'POST',
        body: { perPayment, perDay, frozen, version, deadline: String(deadline), signature },
      });
      check();
      if (!answer.ok) {
        if (stop && answer.code === 'personal_pay.card_changed') {
          if (!retry) return submit(true);
          throw new Error('Your card changed before it could freeze. Check it and press Freeze again.');
        }
        if (answer.code === 'personal_pay.frozen') throw new Error('Your account is frozen. Only a card freeze is available.');
        throw new Error('Check your card again before changing it. We couldn’t confirm the result.');
      }
      checkCard(answer.data, owner);
      return answer.data;
    }
    return submit(false);
  });
  if (!result) throw new Error('Finish the other request in your wallet first.');
  return result.done;
}
