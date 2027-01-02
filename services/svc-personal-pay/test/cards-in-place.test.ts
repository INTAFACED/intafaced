import { randomBytes } from 'node:crypto';
import {
  CARD_CONFIRM_TOTAL,
  DEPLOYER,
  FIRST_WALLET_CARD_BYTECODE,
  LEAVE_ABI,
  MORE_CARDS_ABI,
  SHARED_LEAVE,
  WALLET_CARD_ABI,
  WALLET_CARD_SLOT,
  cardConfirmationTypedData,
  cardPaymentTypedData,
  cardTermsTypedData,
  configureCardCall,
  endCardCall,
  endCardTypedData,
  firstMoreCardsCreation,
  heldCardConfirmationTypedData,
  heldCardPaymentTypedData,
  heldCardProof,
  heldCardTypedData,
  leaveCall,
  leaveTypedData,
  moreCardsAddress,
  payOnceAddress,
  payOnceDeployment,
  setCardCall,
  sharedPayCall,
  spendCall,
  spendId,
  spendTypedData,
  walletCardAddress,
  walletCardCreation,
  walletCardId,
  walletCardProof,
  type SpendTerms,
} from '@intafaced/personal-pay-vault';
import { concatHex, encodeAbiParameters, encodeFunctionData, keccak256, parseAbi, toHex, type Address, type Hex } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { USD } from './support/chain.js';
import { signWith, until, usd, World } from './support/world.js';

/** Cards that were made and paid with on a practice network before their contracts counted any 24 hours. */
let w: World;
beforeAll(async () => void (w = await World.create()));
afterAll(async () => w?.stop());

const DAY = 86_400n;
const pay = payOnceAddress(USD);
const [everyday, shared] = [walletCardAddress(pay), moreCardsAddress(pay)];
const [owner, holder, shop] = [1, 2, 3].map(() => privateKeyToAccount(generatePrivateKey())) as [Key, Key, Key];
type Key = ReturnType<typeof privateKeyToAccount>;
const signCard = (key: Key, words: object) => key.signTypedData(words as Parameters<Key['signTypedData']>[0]);
const FIRST_PAY = parseAbi([
  'struct Terms { address payer; address partner; address guard; uint256 amount; uint256 ours; bytes32 purpose; uint256 until; }',
  'function pay(Terms t, uint256 validBefore, bytes signature, bytes proof)',
]);
const firstProof = (cardId: Hex, deadline: bigint, signature: Hex) =>
  encodeAbiParameters(
    [
      {
        type: 'tuple',
        components: ['bytes32', 'uint64', 'bytes', 'bytes'].map((type, i) => ({ name: `p${i}`, type })),
      },
    ],
    [{ p0: cardId, p1: deadline, p2: signature, p3: '0x' }],
  );

// Catches: a renewed contract in which a card has forgotten its owner, its limit, what it paid since yesterday, or the word that ends it.
it('keep their owner, holder, limit, leave and end word, and what they paid in the last 24 hours counts from then on', async () => {
  const { chain } = w;
  const at = 84_532;
  const now = async () => (await chain.read.getBlock()).timestamp;
  await chain.mint(owner.address, usd(1_000));
  await chain.stranger(DEPLOYER, payOnceDeployment(USD));
  for (const [name, creation] of [
    ['wallet-card', walletCardCreation(pay, FIRST_WALLET_CARD_BYTECODE)],
    ['more-cards', firstMoreCardsCreation(pay)],
  ] as const)
    await chain.stranger(DEPLOYER, concatHex([keccak256(toHex(`intafaced/personal-pay/${name}/v1`)), creation]));
  expect(await chain.read.getCode({ address: shared })).toBeDefined();

  // Five minutes before midnight in UTC, so that the seconds this test takes itself change nothing.
  await chain.wait(2n * DAY - ((await now()) % DAY) - 300n);
  const midnight = ((await now()) / DAY + 1n) * DAY;
  const deadline = (await now()) + 3n * DAY;
  const terms = {
    owner: owner.address,
    signer: owner.address,
    slot: WALLET_CARD_SLOT,
    perPayment: usd(80),
    perDay: usd(80),
    frozen: false,
  };
  const first = { ...terms, version: 0n, deadline };
  await chain.stranger(
    everyday,
    configureCardCall(first, await signCard(owner, cardTermsTypedData({ chainId: at, guard: everyday }, first))),
  );
  const mine = walletCardId(owner.address, WALLET_CARD_SLOT);
  const slot: Hex = `0x${'1a'.repeat(32)}`;
  const theirs = walletCardId(owner.address, slot);
  const place = { chainId: at, guard: shared };
  const card = { owner: owner.address, slot, holder: holder.address, limit: usd(80), version: 0n, deadline };
  await chain.stranger(shared, setCardCall(card, await signWith(owner, heldCardTypedData(place, card))));
  const endWord = await signWith(owner, endCardTypedData(place, theirs));
  const domain = { name: 'TEST USD', version: '1', chainId: at, verifyingContract: USD as Address };
  const leave = { owner: owner.address, guard: shared, value: SHARED_LEAVE, nonce: 0n, deadline };
  await chain.stranger(USD, leaveCall(leave, await signWith(owner, leaveTypedData(domain, leave))));

  const pays = (payer: Address, guard: Address, dollars: number): SpendTerms => ({
    ...{ payer, partner: shop.address, guard, amount: usd(dollars), ours: 0n, purpose: `0x${randomBytes(32).toString('hex')}`, until: 0n },
  });
  const numbered = (t: SpendTerms) => spendId({ chainId: at, pay }, t);
  const dollarsOf = (who: Key, t: SpendTerms) => signWith(who, spendTypedData(domain, pay, { terms: t, validBefore: deadline }));
  const withMine = async (dollars: number) => {
    const t = pays(owner.address, everyday, dollars);
    const p = { cardId: mine, version: 1n, paymentId: numbered(t), to: shop.address, amount: t.amount, deadline };
    const place = { chainId: at, guard: everyday };
    const words = [cardPaymentTypedData(place, p), cardConfirmationTypedData(place, p)] as const;
    const proof = walletCardProof(p, await signCard(owner, words[0]), await signCard(owner, words[1]));
    return chain.stranger(pay, spendCall(t, { validBefore: deadline, signature: await dollarsOf(owner, t), proof }));
  };
  const heldWords = (t: SpendTerms) => ({ cardId: theirs, paymentId: numbered(t), to: shop.address, amount: t.amount, deadline });
  const withTheirsBefore = async (dollars: number) => {
    const t = pays(holder.address, shared, dollars);
    const proof = firstProof(theirs, deadline, await signWith(holder, heldCardPaymentTypedData(place, heldWords(t))));
    const args = [t, deadline, await dollarsOf(holder, t), proof] as const;
    return chain.stranger(shared, encodeFunctionData({ abi: FIRST_PAY, functionName: 'pay', args }));
  };
  const withTheirs = async (dollars: number) => {
    const t = pays(shared, shared, dollars);
    const words = heldWords(t);
    const confirmation = await signWith(holder, heldCardConfirmationTypedData(place, words));
    const proof = heldCardProof(words, await signWith(holder, heldCardPaymentTypedData(place, words)), { confirmation });
    return chain.stranger(shared, sharedPayCall(t, proof));
  };
  // Two in one day of the calendar, and one in the next, 110 dollars within minutes.
  for (const one of [withMine, withTheirsBefore]) {
    await one(30);
    await one(20);
  }
  const before = await now();
  expect(before).toBeLessThan(midnight);
  await chain.wait(midnight - before);
  for (const one of [withMine, withTheirsBefore]) await one(60);
  expect(await chain.read.readContract({ address: USD, abi: LEAVE_ABI, functionName: 'allowance', args: [owner.address, shared] })).toBe(
    SHARED_LEAVE,
  );

  await w.start();
  await until('the newest contracts to be there', () => w.app.moreCards && w.app.cards, { good: (is) => is });
  const read = async () => {
    const [a, b] = await Promise.all([
      chain.read.readContract({ address: everyday, abi: WALLET_CARD_ABI, functionName: 'read', args: [mine] }),
      chain.read.readContract({ address: shared, abi: MORE_CARDS_ABI, functionName: 'read', args: [theirs] }),
    ]);
    return [a, b] as const;
  };
  const [a, b] = await read();
  expect(a).toMatchObject({ owner: owner.address, signer: owner.address, version: 1n, perDay: usd(80), frozen: false, spent: usd(110) });
  expect(a.sinceConfirmation).toBeLessThanOrEqual(CARD_CONFIRM_TOTAL);
  expect(b).toMatchObject({ owner: owner.address, holder: holder.address, version: 1n, limit: usd(80), over: false, spent: usd(110) });
  const frees = b.frees - DAY;
  expect(frees).toBeLessThan(midnight);

  // Nothing more until the first ones are a day old, and then only what they free.
  for (const one of [withMine, withTheirs]) await expect(one(1)).rejects.toThrow();
  await chain.wait(midnight + DAY - 120n - (await now()));
  for (const one of [withMine, withTheirs]) {
    await expect(one(21)).rejects.toThrow();
    await one(20);
  }
  expect((await read()).map(({ spent }) => spent)).toEqual([usd(80), usd(80)]);
  // The owner's word of before still ends it.
  await chain.stranger(shared, endCardCall(owner.address, slot, endWord));
  expect((await read())[1].over).toBe(true);
  await expect(withTheirs(1)).rejects.toThrow();
  // Each dollar went to the shop once, and the next start touches nothing.
  const code = await chain.read.getCode({ address: shared });
  await w.app.network.putCards('moreCards');
  expect(await chain.read.getCode({ address: shared })).toBe(code);
  const sums = [owner.address, holder.address, shop.address].map((one) => w.app.network.balance(one));
  expect(await Promise.all(sums)).toEqual([usd(740), 0n, usd(260)]);
});
