import { allSavingsPlaces, PRICE_PLACE } from '@intafaced/savings-pool';
import { zeroAddress, type Address } from 'viem';
import { DEPLOYER } from './deployer.js';
import { LONGEST_LINK, vaultAddress } from './link.js';
import { moreCardsAddress } from './more-cards.js';
import { payOnceAddress, PRACTICE_HOUSE } from './pay-once.js';
import { payTogetherAddress } from './pay-together.js';
import { walletCardAddress } from './wallet-card.js';

/** The dollars of a network, and where our part goes there. `house` left out: nobody has named one, so it is the one for practice. */
export interface Dollars {
  readonly token: Address;
  readonly house?: Address | null | undefined;
}
/**
 * Where each contract of ours stands, by the name of its file. All of them take dollars only by their own calls, and whatever is simply sent to one stays there
 * for good. A new contract belongs in here, and `nobodys.test.ts` fails until it is.
 */
export const OUR_CONTRACTS: Readonly<Record<string, (d: Dollars) => readonly Address[]>> = {
  LinkVault: ({ token }) => [vaultAddress(token, LONGEST_LINK)],
  PayOnce: (d) => [pay(d)],
  WalletCard: (d) => [walletCardAddress(pay(d))],
  MoreCards: (d) => [moreCardsAddress(pay(d))],
  PayTogether: (d) => [payTogetherAddress(pay(d))],
  // The ones before still hold what was signed for them.
  Savings: ({ token }) => allSavingsPlaces(token).map(({ address }) => address),
  PracticePrice: () => [PRICE_PLACE.address],
};
const pay = ({ token, house }: Dollars): Address => payOnceAddress(token, house ?? PRACTICE_HOUSE);

/**
 * Ours that stand at an address which doesn't follow from a token here, old ones included: they were put up once, and what is sent to one of them is lost on
 * whichever network it is sent. Somebody's own protected account (`AccountKeeper.sol`) isn't here, because people are paid into those on purpose.
 */
export const STANDS: Readonly<Record<string, Address>> = {
  // The payout desk, for Circle's test dollars, and from its code for those and for the dollars of a practice network.
  PayoutDesk: '0xF4D7ecC629EAe41247BE56e5EeD72c1f999DB00E',
  PayoutDeskByCode: '0x81d8BD613B28eB65d79cD33463edAE3E8d3a4920',
  PayoutDeskInPractice: '0x205BC900d90740b48C8Bd42fF941BED4682c6f09',
  // Orders on the network, `packages/onchain-desk-contract/src/network.ts`.
  RepeatOrder: '0x61FCa4bafE6c7dAb826F161f7069ae246d182cD3',
  StopOrder: '0xc9Ef086E54E8F5c358F29F0220D8684bA1E20d62',
  // `services/svc-protocol/deployments/base-sepolia.json`.
  TEST: '0x780627a9d781edf08bd81fbf2263fa85dd8c135e',
  SmartAccount: '0x0f06b94ed8fbede67c5da6e566855ebe4fd8d0df',
  AccountFactory: '0x6573a525de6c7428a8b1c07fb5986d789f7694f4',
  PoolFactory: '0x0ddaf1c1d7b3cabb38b083052e73d4285dce8611',
  ConstantProductPool: '0x19F9639830DC27093Ff34f7E01Da8a26f1aE3D28',
  SovereignVenue: '0x78fbe21605d9424efdd6b2fddc4e846e8c746a4b',
  ScopedPaymaster: '0xa5b27bcd2b1a5c0335d5929cac9a093a238ec7d6',
  SovereignEscrow: '0xc8ab604a513ec25752fed1a3f0037bec208e7384',
  SovereignRouter: '0x8d28045bbe8a1aed986751257c5711524a7ec73f',
  StealthAnnouncer: '0x5744f51ca4856643cac0cd241df1883244a48936',
  RankAttestation: '0xd2a07c89f8b84e0e4e9d4b54509cd2ee25407828',
  RoyaltyMarket: '0xb53c0ad55ef393a5d768b9e595319ed5f60233d3',
  UserElectedRecovery: '0x65dd45d6c42b17c3ffb9e4f8b058f9fdcaea9c90',
  SovereignNft: '0x03e61ab30f38708daa30b87db14a7f4f6cb01407',
  RwaRegistry: '0x7ba4298c20f914f45574c601183b917350b9406a',
  TreasuryYieldVault: '0x2392ab33626314fc7561f00473029e8c500c143c',
  MerchantAccept: '0x6d890d08afd61a067aad1acc3532b55109a5e296',
  CrewVault: '0xcbf56214139bf9698ba7f2b1231f1f87f86b0903',
  LegacyVault: '0xc5abd1ec4bec16f2066e47042cf8482e4694b31f',
  FailClosedOracle: '0x630b0e0df4edc7423a36f3afca477819d6581678',
  // Put up with those, and gone from that list since (September to December 2026). They still stand there.
  DeployerReputation: '0x0291749959de97b688658babc05445389d651540',
  FairLaunch: '0xbc5227e71f456e3910ba7b5382054c8f1b2bfaf3',
  IsolatedLendingMarket: '0x7abcf6cdb6bdf481c318562a075369160c575e7d',
  LaunchLpLock: '0x8425454b749c6898afd573cb230bba991ed79215',
  LaunchVesting: '0x6813b7f4215bc3b9658080900e97322122a3f475',
  MemeLaunch: '0x211ab60691cb309505f6ce3c1761ad362d05506a',
  PasskeyOwner: '0x8e6c9bca18fda27d4742cabfaa12312f4e5f461c',
  TokenFactory: '0x2df184ca3191285b772b6f65bb310ff8117bf5fd',
};

const known = new Map<string, ReadonlySet<string>>();
/**
 * True: dollars sent to this address never come back out, because nobody has a key for it. Every service that lets somebody type an address asks here. It knows
 * ours and the coin's own, and can't know what other people have put on the network.
 */
export function isNobodys(address: string, dollars: Dollars): boolean {
  const key = `${dollars.token}:${dollars.house ?? ''}`.toLowerCase();
  let all = known.get(key);
  if (all === undefined) {
    const ours = Object.values(OUR_CONTRACTS).flatMap((at) => at(dollars));
    all = new Set(
      [zeroAddress, DEPLOYER, PRACTICE_HOUSE, dollars.token, ...ours, ...Object.values(STANDS)].map((one) => one.toLowerCase()),
    );
    known.set(key, all);
  }
  return all.has(address.toLowerCase());
}
