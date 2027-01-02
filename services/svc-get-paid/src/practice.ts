import { hexOf, messageOf, Refusal } from '@intafaced/feature-kit';
import { practiceChatSchema, type PracticeChat } from '@intafaced/get-paid-contract';
import { parseEther, parseTransaction, type Address, type PrivateKeyAccount } from 'viem';
import { toAmount, toUnits } from './money.js';
import { FEE_GAS, type Network } from './network.js';
import { inTurn } from './turns.js';

const DOLLARS = toUnits('500');
/** Coins for a few payments, and no more: they count in what somebody has. */
const COINS = parseEther('0.001');
/** A wallet app sets aside up to twice what the network asks now, and the price can rise until they press. */
const SPARE = 4n;
const MOST_AN_HOUR = 600;
const MOST_PEOPLE = 5;
/** So often one offer can be tried with made-up people in an hour. */
const MOST_TIMES = 12;
/** What a wallet asks with, as it came. */
const listOf = (asked: string): readonly unknown[] => {
  try {
    const list: unknown = JSON.parse(asked);
    if (Array.isArray(list)) return list;
  } catch {
    /* it is no list either */
  }
  throw new Refusal('get_paid.input_invalid', 'That isn’t a question to the network.');
};
const HOUR_MS = 3_600_000;

interface Asked {
  readonly door: string;
  readonly account: string;
  readonly do: string;
}
/**
 * Only on a network of ours, where nothing is worth anything: dollars for a wallet that a page made, made-up people who buy, and the chat that the town
 * plays. The town is a program of its own and knows nothing that a stranger wouldn't: its people open the same links and sign with keys of their own.
 */
export class Practice {
  /** The link of the made-up leader, for whoever wants to see how it is to buy. */
  example: string | null = null;
  private given: number[] = [];
  private sent: number[] = [];
  /** One after the other: two at once would take the same number of the giver's account. */
  private readonly turn = inTurn();
  private readonly tried = new Map<string, number[]>();
  constructor(
    private readonly network: Network,
    private readonly giver: PrivateKeyAccount,
    private readonly town: string | null,
  ) {}

  /** Coins for the network's fee, for a wallet that sends by itself and couldn't pay it. Whoever can gets none. */
  async coins(wallet: Address): Promise<void> {
    await this.turn('giver', async () => {
      const { client } = this.network;
      const [has, each] = await Promise.all([client.getBalance({ address: wallet }), client.getGasPrice()]);
      const enough = each * FEE_GAS * SPARE;
      if (has >= enough) return;
      const upTo = enough * 2n > COINS ? enough * 2n : COINS;
      await this.network.give(this.giver, wallet, upTo - has);
    });
  }
  async dollars(wallet: Address, amount?: string): Promise<{ has: string }> {
    const upTo = amount === undefined ? DOLLARS : toUnits(amount);
    await this.coins(wallet);
    const has = await this.network.balance(wallet).catch(() => {
      throw new Refusal('get_paid.network_unseen', 'We can’t see the network right now. Try again in a moment.');
    });
    if (has >= upTo) return { has: toAmount(has) };
    this.given = this.given.filter((at) => Date.now() - at < HOUR_MS);
    if (this.given.length >= MOST_AN_HOUR)
      throw new Refusal('get_paid.too_many', 'A lot of people are trying this right now. Come back in an hour.');
    this.given.push(Date.now());
    await this.turn('giver', () => this.network.mint(this.giver, wallet, upTo - has));
    return { has: toAmount(upTo) };
  }

  /** A wallet of theirs asks the network through here. It hands in payments of these dollars, and nothing else. */
  async asks(method: string, asked: string): Promise<string> {
    const params = listOf(asked);
    if (method === 'eth_sendRawTransaction') {
      const [raw] = params;
      const { to, data } = typeof raw === 'string' && /^0x[0-9a-f]+$/i.test(raw) ? parseTransaction(hexOf(raw)) : {};
      if (to?.toLowerCase() !== this.network.at.token || data === undefined || !this.network.isPayCall(data))
        throw new Refusal('get_paid.input_invalid', 'Only payments of these dollars go out here.');
      this.sent = this.sent.filter((at) => Date.now() - at < HOUR_MS);
      if (this.sent.length >= MOST_AN_HOUR)
        throw new Refusal('get_paid.too_many', 'A lot of people are trying this right now. Come back in an hour.');
      this.sent.push(Date.now());
    }
    const said = await this.network.raw(method, params).catch((err: unknown) => {
      throw new Refusal('get_paid.network_unseen', messageOf(err).split('\n')[0]?.slice(0, 200) ?? '');
    });
    return JSON.stringify(said ?? null);
  }

  private async ask(path: string, body: object): Promise<{ status: number; json: unknown }> {
    const unset = () => new Refusal('get_paid.chat_unseen', 'The chat doesn’t answer right now. Try again in a moment.');
    if (this.town === null) throw unset();
    const answer = await fetch(`${this.town.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8_000),
    }).catch(() => {
      throw unset();
    });
    return { status: answer.status, json: await answer.json().catch(() => null) };
  }
  async people(offer: { readonly id: string; readonly code: string }): Promise<{ coming: number }> {
    const before = (this.tried.get(offer.id) ?? []).filter((at) => Date.now() - at < HOUR_MS);
    if (before.length >= MOST_TIMES) throw new Refusal('get_paid.too_many', 'Enough people for now. Come back in an hour.');
    if (this.tried.size > 5_000) this.tried.clear();
    this.tried.set(offer.id, [...before, Date.now()]);
    const { status } = await this.ask('/town/people', { code: offer.code, count: MOST_PEOPLE });
    if (status !== 200) throw new Refusal('get_paid.chat_unseen', 'Nobody is home right now. Try again in a moment.');
    return { coming: MOST_PEOPLE };
  }
  async chat(asked: Asked): Promise<PracticeChat> {
    const { status, json } = await this.ask('/town/chat', asked);
    if (status === 404) throw new Refusal('get_paid.not_found', 'This door leads nowhere. Open it again from your page.');
    if (status !== 200) throw new Refusal('get_paid.chat_unseen', 'The chat doesn’t answer right now. Try again in a moment.');
    return practiceChatSchema.parse(json);
  }
}
