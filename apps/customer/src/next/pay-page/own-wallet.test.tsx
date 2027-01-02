// @vitest-environment happy-dom
/** Whoever pays sends it from their own wallet: what it is asked for, what it is never asked for, and what they read when it can't. */
import { offerData, type Page, type Payment, type Purchase } from '@intafaced/get-paid-contract';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { encodeFunctionData, parseAbi } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

vi.mock('../ui/glass/pool', () => ({
  Pool: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pane: ({ children, className }: { children: ReactNode; className?: string }) => <section className={className}>{children}</section>,
}));
import { rememberBought } from './calls';
import { PayPage } from './page';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const CODE = 'abcdefghijkl',
  seller = privateKeyToAccount(generatePrivateKey()),
  buyer = privateKeyToAccount(generatePrivateKey()),
  TOKEN = `0x${'d0'.repeat(20)}` as const,
  OTHER = `0x${'ee'.repeat(20)}` as const,
  network = { name: 'Base Sepolia', chainId: 84532, token: TOKEN, coin: 'USDC' },
  leader = { handle: 'maya', since: '2026-12-31T05:00:00.000Z', wallet: seller.address, trading: null };
const page = (more: Partial<Page> = {}): Page => ({
  code: CODE,
  kind: 'sale',
  title: 'Two coffees',
  amount: '20',
  every: null,
  freeDays: 0,
  months: 1,
  leader,
  group: null,
  invoice: null,
  shop: 'Corner',
  dueAt: new Date(Date.now() + 900_000).toISOString(),
  shut: null,
  network,
  practice: true,
  sends: 'buyer',
  signed: null,
  ...more,
});
const nonceOf = async (id: string): Promise<`0x${string}`> => {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`get-paid:number:${id}`));
  return `0x${Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')}`;
};
const ABI = parseAbi([
  'function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)',
]);

/** A service with one sale, and a wallet beside the page. Each can be told to behave badly. */
class World {
  sold: Page = page();
  /** What has happened to the payment. */
  is: 'to_sign' | 'yours' | 'sending' | 'arrived' | 'paid' = 'to_sign';
  id = '';
  until = Math.floor(Date.now() / 1000) + 600;
  /** What was signed gets there, and the answer never comes. */
  hangs = false;
  /** Whom the last look pays. */
  pays: `0x${string}` = seller.address;
  /** What the last look hands to the wallet besides: another signature, or a payment that can be taken for longer. */
  hands: `0x${string}` = `0x${'11'.repeat(65)}`;
  longer = 0n;
  /** As with real money: nothing is made before the wallet has shown that it is theirs. And what came along to show it. */
  wantsProof = false;
  /** The same wallet has opened it on another device since. */
  isElsewhere = false;
  proof: unknown = undefined;
  readonly calls: string[] = [];
  // ---- the wallet
  chain = '0x14a34';
  switches = true;
  code: Record<string, string> = { [TOKEN]: '0x60' };
  coins = '0xde0b6b3a7640000';
  sends: 'yes' | 'declines' | 'nonsense' = 'yes';
  readonly asked: string[] = [];
  readonly out: { to: string; data: string; from: string; value: string }[] = [];

  payment(): Payment {
    const at = new Date().toISOString(),
      state = this.is === 'yours' ? 'held' : this.is;
    return {
      id: this.id,
      how: 'wallet',
      n: 1,
      amount: this.sold.amount,
      state,
      why: this.is === 'yours' ? 'yours' : null,
      final: this.is === 'paid',
      startsAt: at,
      payBefore: new Date(this.until * 1000).toISOString(),
      covers: { from: at, until: at },
      transaction: null,
      back: '0',
      backComing: '0',
      paidAt: null,
      backAt: null,
    };
  }
  purchase(): Purchase {
    return {
      id: this.id,
      code: CODE,
      title: this.sold.title,
      kind: this.sold.kind,
      leader,
      amount: this.sold.amount,
      every: null,
      state: this.is === 'to_sign' ? 'to_sign' : this.is === 'arrived' || this.is === 'paid' ? 'on' : 'going',
      paidUntil: null,
      outAt: null,
      next: null,
      asks: null,
      off: '0',
      seat: null,
      payments: [this.payment()],
      address: null,
      can: this.is === 'yours' || this.is === 'sending' ? ['send'] : [],
      createdAt: new Date().toISOString(),
    };
  }
  async words() {
    const fields = { from: 'address', to: 'address', value: 'uint256', validAfter: 'uint256', validBefore: 'uint256', nonce: 'bytes32' },
      of = (all: Record<string, string>) => Object.entries(all).map(([name, type]) => ({ name, type }));
    return {
      id: this.id,
      typedData: {
        domain: { name: 'USD Coin', version: '2', chainId: this.sold.network.chainId, verifyingContract: this.sold.network.token },
        primaryType: 'TransferWithAuthorization',
        types: {
          EIP712Domain: of({ name: 'string', version: 'string', chainId: 'uint256', verifyingContract: 'address' }),
          TransferWithAuthorization: of(fields),
        },
        message: {
          from: buyer.address,
          to: seller.address,
          value: String(BigInt(this.sold.amount.split('.')[0] ?? 0) * 1_000_000n),
          validAfter: '0',
          validBefore: String(this.until),
          nonce: await nonceOf(this.id),
        },
      },
    };
  }
  async data(): Promise<string> {
    return encodeFunctionData({
      abi: ABI,
      functionName: 'transferWithAuthorization',
      args: [
        buyer.address,
        this.pays,
        BigInt(this.sold.amount.split('.')[0] ?? 0) * 1_000_000n,
        0n,
        BigInt(this.until) + this.longer,
        await nonceOf(this.id),
        this.hands,
      ],
    });
  }
  readonly fetch = vi.fn(async (path: string, { method, body = '{}' }: { method: string; body?: string }) => {
    if (method === 'POST') this.calls.push(path.replace('/api/get-paid/v1/open', '').replace(this.id === '' ? '-' : this.id, 'ID'));
    const is = async (): Promise<unknown> => {
      if (path.endsWith('/buys')) {
        const asked = JSON.parse(body) as { id: string; proof?: unknown };
        this.proof = asked.proof;
        if (this.wantsProof && asked.proof === undefined)
          return { error: { code: 'get_paid.prove_wallet', message: 'Your wallet confirms first that it’s yours.' } };
        this.id = asked.id;
        return { purchase: this.purchase(), toSign: [await this.words()] };
      }
      if (path.endsWith('/receipt')) return { name: 'receipt-one.pdf', pdf: btoa('%PDF') };
      if (path.endsWith('/sign')) {
        if (this.isElsewhere) return { error: { code: 'get_paid.not_found', message: 'There is nothing here.' } };
        this.is = 'yours';
        if (this.hangs) return new Promise(() => undefined);
      }
      if (path.endsWith('/send')) {
        this.is = 'sending';
        return {
          purchase: this.purchase(),
          send: { payment: this.id, chainId: this.sold.network.chainId, to: this.sold.network.token, data: await this.data() },
        };
      }
      return path.includes('/buys/') ? this.purchase() : this.sold;
    };
    const said = await is();
    return new Response(JSON.stringify(said), { status: typeof said === 'object' && said !== null && 'error' in said ? 412 : 200 });
  });
  readonly provider = {
    request: async ({ method, params = [] }: { method: string; params?: unknown[] | object }): Promise<unknown> => {
      const [first] = Array.isArray(params) ? params : [];
      switch (method) {
        case 'eth_requestAccounts':
        case 'eth_accounts':
          return [buyer.address];
        case 'eth_chainId':
          return this.chain;
        case 'wallet_switchEthereumChain':
          if (!this.switches) throw Object.assign(new Error('no'), { code: 4001 });
          this.chain = '0x14a34';
          return null;
        case 'eth_getCode':
          return this.code[String(first)] ?? '0x';
        case 'eth_getBalance':
          return this.coins;
        case 'eth_gasPrice':
          return '0x3b9aca00';
        case 'eth_signTypedData_v4':
          this.asked.push('sign');
          return `0x${'11'.repeat(65)}`;
        case 'eth_sendTransaction':
          this.asked.push('send');
          if (this.sends === 'declines') throw Object.assign(new Error('no'), { code: 4001 });
          if (this.sends === 'nonsense') throw new Error('lost');
          this.out.push(first as (typeof this.out)[number]);
          return `0x${'aa'.repeat(32)}`;
        default:
          throw new Error(method);
      }
    },
  };
}
let w: World, root: Root, at: HTMLElement;
const announce = (): void =>
  void window.dispatchEvent(
    new CustomEvent('eip6963:announceProvider', {
      detail: { info: { uuid: 'one', name: 'Foxy', rdns: 'x.foxy', icon: '' }, provider: w.provider },
    }),
  );
beforeEach(() => {
  rememberBought(CODE, null);
  localStorage.clear();
  w = new World();
  vi.stubGlobal('fetch', w.fetch);
  window.addEventListener('eip6963:requestProvider', announce);
});
const close = async (): Promise<void> => {
  await act(async () => root.unmount());
  at.remove();
};
afterEach(async () => {
  await close();
  window.removeEventListener('eip6963:requestProvider', announce);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
/** A seller's link names their address. */
async function open(hash = `#to=${seller.address}`): Promise<void> {
  history.replaceState(null, '', `/pay/${CODE}${hash}`);
  at = document.body.appendChild(document.createElement('div'));
  root = createRoot(at);
  await act(async () => root.render(<PayPage />));
  await sees(() => expect(at.textContent).not.toMatch(/Loading/));
}
const sees = (check: () => void): Promise<void> =>
  vi.waitFor(
    async () => {
      await act(async () => undefined);
      check();
    },
    { timeout: 20_000 },
  );
const button = (words: string) => [...at.querySelectorAll('button')].find((b) => b.textContent === words);
const press = async (words: string): Promise<void> => {
  await sees(() => expect(button(words)?.disabled, `${words} in ${at.textContent}`).toBe(false));
  await act(async () => button(words)?.click());
};
const reads = (words: string): Promise<void> => sees(() => expect(at.textContent).toContain(words));

// Catches: a second payment, or one that says paid too early. Here they say no to sending at first, and close the page.
test('their wallet signs once and sends once, also after a no and a closed page, and it says Paid only when it is final', async () => {
  w.sends = 'declines';
  await open(`#to=${seller.address}`);
  await press('Foxy');
  await press('Pay $20');
  await reads('Rejected in your wallet. Nothing was sent.');
  await reads('Not sent yet');
  expect([...at.querySelectorAll<HTMLElement>('.gp-steps li')].map((x) => x.dataset.is)).toEqual(['done', 'now', 'later']);
  await close();

  w.sends = 'yes';
  await open();
  await reads('You’ve signed it, and your wallet hasn’t sent it.');
  await press('Send it from Foxy');
  await sees(() => expect(w.out).toHaveLength(1));
  expect(w.asked).toEqual(['sign', 'send', 'send']);
  expect(w.out[0]).toMatchObject({ from: buyer.address, to: TOKEN, data: await w.data(), value: '0x0' });
  // It is on its way: nothing here sends it again.
  await reads('Sending payment');
  expect(button('Send $20')).toBeUndefined();

  w.is = 'arrived';
  await reads('Received');
  expect([...at.querySelectorAll('h2')].map((h) => h.textContent)).not.toContain('Paid');
  expect(at.textContent).toContain('For a few more minutes the network could still undo it.');
  await close();
  expect(button('Save receipt (PDF)')).toBeUndefined();
  w.is = 'paid';
  await open();
  await sees(() => expect([...at.querySelectorAll('h2')].map((h) => h.textContent)).toContain('Paid'));
  const saved = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:one');
  // Here a click would leave the page of this test.
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  await press('Save receipt (PDF)');
  await sees(() => expect(saved).toHaveBeenCalledOnce());
  const [[file] = []] = saved.mock.calls;
  expect(file instanceof Blob ? await file.text() : file).toBe('%PDF');
});

test('a wallet that gives no clear answer is never said to have sent nothing, and it can be sent again', async () => {
  w.sends = 'nonsense';
  await open();
  await press('Foxy');
  await press('Pay $20');
  await reads('Foxy gave no clear answer. Look there whether it was sent. However often you send it, it’s paid once.');
  expect(button('Send $20')?.disabled).toBe(false);
});

// Catches: a service that is broken into and hands the wallet a payment to somebody else.
test.each([
  ['would pay somebody else', { pays: OTHER }],
  ['carries another signature than theirs', { hands: `0x${'22'.repeat(65)}` as const }],
  ['could be taken for an hour', { longer: 3_600n }],
])('what %s never reaches the wallet', async (_, is) => {
  await open();
  await press('Foxy');
  Object.assign(w, is);
  await press('Pay $20');
  await reads('What has to be sent isn’t this payment. Nothing was sent.');
  expect(w.asked).toEqual(['sign']);
});

test.each([
  ['that refuses to switch', { chain: '0x1', switches: false }, 'Foxy is on another network. Switch it to Base Sepolia'],
  ['whose network has other dollars', { code: {} }, 'Foxy doesn’t find these dollars on its Base Sepolia.'],
  ['that is a contract', { code: { [TOKEN]: '0x60', [buyer.address]: '0x60' } }, 'This wallet is a contract, and can’t pay here.'],
  ['with nothing for the fee', { coins: '0x0' }, 'Your wallet pays the network fee, and has no coins for it. Add a little ETH'],
])('a wallet %s reads so before it is asked for anything', async (_, is, words) => {
  Object.assign(w, is);
  await open();
  await press('Foxy');
  await reads(words);
  expect(w.asked).toEqual([]);
  expect(w.calls).toEqual([]);
  expect(button('Pay $20')).toBeUndefined();
});
test('a plain key that lends itself to a contract can pay', async () => {
  w.code[buyer.address] = `0xef0100${'ab'.repeat(20)}`;
  await open();
  await press('Foxy');
  await sees(() => expect(button('Pay $20')).toBeDefined());
});

// Catches: whoever closes the page while their yes is on its way, and then reads on their own sale that somebody else is paying it.
test('whoever signed and closed the page before the answer came back finds it here and sends it', async () => {
  w.hangs = true;
  await open();
  await press('Foxy');
  await press('Pay $20');
  await sees(() => expect(w.is).toBe('yours'));
  await close();

  w.hangs = false;
  w.sold = page({ shut: 'busy', busyUntil: new Date(Date.now() + 600_000).toISOString() });
  await open();
  await reads('You’ve signed it, and your wallet hasn’t sent it.');
  await press('Send it from Foxy');
  await sees(() => expect(w.out).toHaveLength(1));
  expect(w.asked).toEqual(['sign', 'send']);
});
// Catches: an address that was swapped on the way, by whoever sent the link on or whoever broke into our server.
test.each([
  ['the link names another address', `#to=${OTHER}`, null],
  ['the link names none that is one', '#to=0x12', null],
  ['somebody else signed it', '', privateKeyToAccount(generatePrivateKey())],
])('nobody can pay when %s', async (_, hash, by) => {
  if (by !== null) w.sold = page({ signed: await signedBy(by, '20') });
  await open(hash);
  await reads('Don’t pay here');
  expect(at.querySelectorAll('.gp-act button, .gp-steps')).toHaveLength(0);
});
const signedBy = (by: typeof seller, amount: string, on = network): Promise<string> => {
  const { domain, types, primaryType, message } = offerData({
      wallet: seller.address,
      code: CODE,
      title: 'Two coffees',
      amount,
      network: on,
    }),
    { EIP712Domain: _, ...own } = types;
  return by.signTypedData({ domain: { ...domain, verifyingContract: TOKEN }, types: own, primaryType, message });
};
test('another price than the seller signed is no price, and the signed one is', async () => {
  w.sold = page({ signed: await signedBy(seller, '20') });
  await open(`#to=${seller.address}`);
  await reads('Signed by the seller’s wallet');
  expect(button('Foxy')).toBeDefined();
  await close();
  w.sold = page({ signed: w.sold.signed ?? null, amount: '200' });
  await open();
  await reads('Don’t pay here');
});

// Catches: somebody who has our server and hands out their own address, signed by their own wallet, to whoever comes by a link that lost the seller's.
test('a link without the seller’s address asks for its end, however small the sum and whatever our server says', async () => {
  w.sold = page({ signed: await signedBy(seller, '20') });
  await open('');
  await press('Foxy');
  await reads('This link has lost the seller’s address.');
  expect(button('Pay $20')?.disabled).toBe(true);
  expect([w.calls, w.asked]).toEqual([[], []]);
  await close();
  await open();
  await press('Foxy');
  await sees(() => expect(button('Pay $20')?.disabled).toBe(false));
});

// Catches: real money that goes where only our own server says it should, by a link that lost the seller's address.
test('with real money a link without the seller’s address can’t be paid, also when somebody has signed it', async () => {
  const real = { ...network, name: 'Base', chainId: 8453 };
  w.sold = page({ network: real, practice: false, signed: await signedBy(seller, '20', real) });
  await open('');
  await reads('This link has lost the seller’s address. Nothing was charged.');
  expect(at.querySelectorAll('.gp-act button, .gp-steps')).toHaveLength(0);
  expect([w.calls, w.asked]).toEqual([[], []]);
});
// Catches: a buyer who is stopped by the question whose wallet this is, or who signs the payment without having been asked it.
test('with real money the wallet first confirms that it is theirs, then signs and sends', async () => {
  w.wantsProof = true;
  await open();
  await press('Foxy');
  await press('Pay $20');
  await sees(() => expect(w.out).toHaveLength(1));
  expect(w.asked).toEqual(['sign', 'sign', 'send']);
  expect(w.proof).toMatchObject({ signature: `0x${'11'.repeat(65)}` });
});

// Catches: "There is nothing here" for somebody who opened the link on the phone as well, and no way on.
test('opened on another device since, it says so, and the next press pays here', async () => {
  w.isElsewhere = true;
  await open();
  await press('Foxy');
  await press('Pay $20');
  await reads('You opened this on another device too. Press again to pay here. Nothing was sent.');
  expect(w.out).toHaveLength(0);
  w.isElsewhere = false;
  await press('Pay $20');
  await sees(() => expect(w.out).toHaveLength(1));
});

// Catches: a step for large sums that somebody can press past.
test('above $1,000 nothing is signed before they typed what the seller read to them, and $1,000 asks for nothing', async () => {
  w.sold = page({ amount: '1001' });
  await open();
  await press('Foxy');
  await reads('Last 6 characters');
  expect(at.textContent?.toLowerCase()).not.toContain(seller.address.slice(-6).toLowerCase());
  expect(button('Pay $1,001')?.disabled).toBe(true);
  const type = (words: string): Promise<void> =>
    act(async () => {
      const field = at.querySelector<HTMLInputElement>('.gp-field input')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, words);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  await type('00000g');
  await press('Pay $1,001');
  await reads('Those aren’t the last 6 characters of the address this pays.');
  expect([w.calls, w.asked]).toEqual([[], []]);
  await type(seller.address.slice(-6).toLowerCase());
  await press('Pay $1,001');
  await sees(() => expect(w.out).toHaveLength(1));
  await close();

  rememberBought(CODE, null);
  Object.assign(w, { sold: page({ amount: '1000' }), is: 'to_sign' });
  await open();
  await press('Foxy');
  await sees(() => expect(button('Pay $1,000')?.disabled).toBe(false));
});
