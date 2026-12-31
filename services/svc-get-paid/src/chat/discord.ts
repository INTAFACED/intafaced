import { setTimeout as sleep } from 'node:timers/promises';
import { fieldOf } from '@intafaced/feature-kit';
import { z } from 'zod';
import { Busy, ChatNo, type Arrival, type ChatAdapter, type Heard, type Place, type Where } from './types.js';

/** As Discord's documentation numbers them. */
const RIGHT = { invite: 1n << 0n, admin: 1n << 3n, rooms: 1n << 4n, server: 1n << 5n, see: 1n << 10n, roles: 1n << 28n } as const;
const WANTS = RIGHT.invite | RIGHT.rooms | RIGHT.see | RIGHT.roles;
const UNKNOWN_MEMBER = 10_007;
const BANNED = 40_007;
const IN_TOO_MANY = 30_001;
/** So long what we know of a server's roles is good enough to say where somebody stands. */
const FRESH_MS = 5_000;
const ROLE = 'Members';
const ROOM = 'members';

const id = z.string().regex(/^\d{1,20}$/);
const user = z.object({ id, username: z.string(), global_name: z.string().nullish() });
const role = z.object({ id, name: z.string(), permissions: z.string(), position: z.number() });
const guild = z.object({ id, name: z.string(), owner_id: id, roles: z.array(role) });
type Guild = z.infer<typeof guild>;
const member = z.object({ roles: z.array(id), joined_at: z.string().nullish() });
const given = z.object({ access_token: z.string(), guild: z.object({ id, name: z.string() }).optional() });

/** Discord says no, and with which number. */
class No extends ChatNo {
  constructor(
    readonly code: number,
    words: string,
  ) {
    super(words);
  }
}
interface Asked<T> {
  readonly output: z.ZodType<T>;
  readonly method?: string;
  readonly body?: object | URLSearchParams;
  /** Whose word it is. Our bot's without it. */
  readonly as?: string;
}

/**
 * Our doorman in Discord, as its API is written down. Somebody says yes to us there and comes back to a page of ours with a code that works once. What
 * opens a leader's rooms is a role, and that is all we give and take: nobody is ever put out of a server they may have been in before.
 */
export class Discord implements ChatAdapter {
  private readonly known = new Map<string, { at: number; guild: Guild }>();
  private self: { app: string; bot: string } | null = null;
  constructor(
    private readonly at: {
      readonly api: string;
      readonly link: string;
      /** Our own address, where Discord sends people back to. */
      readonly back: string;
      readonly token: string;
      readonly secret: string;
    },
  ) {}

  private async call<T>(path: string, { output, method = 'GET', body, as }: Asked<T>): Promise<T> {
    const form = body instanceof URLSearchParams;
    const answer = await fetch(`${this.at.api.replace(/\/$/, '')}${path}`, {
      method,
      headers: {
        authorization: as ?? `Bot ${this.at.token}`,
        ...(body === undefined ? {} : { 'content-type': form ? 'application/x-www-form-urlencoded' : 'application/json' }),
      },
      ...(body === undefined ? {} : { body: form ? body.toString() : JSON.stringify(body) }),
      signal: AbortSignal.timeout(8_000),
    }).catch(() => {
      throw new Error('Discord did not answer');
    });
    const said: unknown = await answer.json().catch(() => null);
    if (answer.ok) return output.parse(said);
    if (answer.status === 429) {
      const wait = fieldOf(said, 'retry_after');
      throw new Busy(typeof wait === 'number' ? Math.ceil(wait * 1000) : 5_000);
    }
    const code = fieldOf(said, 'code');
    if ([400, 403, 404].includes(answer.status))
      throw new No(typeof code === 'number' ? code : 0, `Discord: ${String(fieldOf(said, 'message') ?? answer.status)}`);
    throw new Error(`Discord answered ${answer.status}`);
  }
  /** Who we are there, as Discord itself says. */
  private async us(): Promise<{ app: string; bot: string }> {
    this.self ??= {
      app: (await this.call('/applications/@me', { output: z.object({ id }) })).id,
      bot: (await this.call('/users/@me', { output: user })).id,
    };
    return this.self;
  }
  private async guild(place: Place, fresh = false): Promise<Guild> {
    const known = this.known.get(place.id);
    if (!fresh && known && Date.now() - known.at < FRESH_MS) return known.guild;
    const now = await this.call(`/guilds/${place.id}`, { output: guild });
    if (this.known.size > 1_000) this.known.clear();
    this.known.set(place.id, { at: Date.now(), guild: now });
    return now;
  }
  private readonly backTo = (leader: boolean): string =>
    `${this.at.back.replace(/\/$/, '')}${leader ? '/my/get-paid/discord' : '/pay/discord'}`;
  private async ask(state: string, leader: boolean): Promise<string> {
    const query = new URLSearchParams({
      client_id: (await this.us()).app,
      response_type: 'code',
      scope: leader ? 'bot identify' : 'identify guilds.join',
      ...(leader ? { permissions: WANTS.toString() } : {}),
      state,
      redirect_uri: this.backTo(leader),
    });
    return `${this.at.link.replace(/\/$/, '')}/oauth2/authorize?${query}`;
  }
  door = (code: string): Promise<string> => this.ask(code, false);
  bringDoor = (code: string): Promise<string> => this.ask(code, true);

  /** The word somebody gave us is used here and forgotten: nothing of it is written down. */
  async comes(code: string, leader: boolean): Promise<Arrival> {
    const said = await this.call('/oauth2/token', {
      method: 'POST',
      as: `Basic ${Buffer.from(`${(await this.us()).app}:${this.at.secret}`).toString('base64')}`,
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: this.backTo(leader) }),
      output: given,
    });
    const me = await this.call('/users/@me', { as: `Bearer ${said.access_token}`, output: user });
    return {
      account: me.id,
      name: me.global_name || `@${me.username}`,
      place: said.guild ? { id: said.guild.id, title: said.guild.name } : null,
      // They are in the server then, and see what everybody sees there. The rooms for members open with the role.
      enter: async (place) => {
        try {
          const body = { access_token: said.access_token };
          // It says who came, and nothing about somebody who was there.
          return (await this.call(`/guilds/${place.id}/members/${me.id}`, { method: 'PUT', body, output: z.unknown() })) ? 'came' : 'there';
        } catch (err) {
          if (err instanceof No && err.code === BANNED) return 'banned';
          if (err instanceof No && err.code === IN_TOO_MANY) return 'full';
          throw err;
        }
      },
    };
  }

  /** Null: they aren't in the server, or never were. */
  private async member(place: Place, account: string): Promise<z.infer<typeof member> | null> {
    try {
      return await this.call(`/guilds/${place.id}/members/${account}`, { output: member });
    } catch (err) {
      if (err instanceof No && err.code === UNKNOWN_MEMBER) return null;
      throw err;
    }
  }
  private rightsOf({ roles, id: everyone }: Guild, theirs: readonly string[]): bigint {
    return roles.filter((r) => r.id === everyone || theirs.includes(r.id)).reduce((all, r) => all | BigInt(r.permissions), 0n);
  }
  async look(place: Place, account: string, seen: Date | null): Promise<Where> {
    const [is, server] = [await this.member(place, account), await this.guild(place)];
    if (is === null) return 'out';
    if (server.owner_id === account || (this.rightsOf(server, is.roles) & (RIGHT.admin | RIGHT.server)) !== 0n) return 'admin';
    if (place.role !== null && is.roles.includes(place.role)) return 'in';
    // Before anybody counts as put out: is there a role at all, as of now?
    if (!(await this.guild(place, true)).roles.some((r) => r.id === place.role)) return 'unmade';
    return seen !== null && Date.parse(is.joined_at ?? '') > seen.getTime() ? 'out' : 'bare';
  }
  private async role(method: 'PUT' | 'DELETE', place: Place, account: string): Promise<void> {
    if (place.role === null) return;
    await this.call(`/guilds/${place.id}/members/${account}/roles/${place.role}`, { method, output: z.unknown() }).catch((err: unknown) => {
      // Somebody who isn't in the server can't be given anything there, and has nothing that could be taken.
      if (!(err instanceof No && err.code === UNKNOWN_MEMBER)) throw err;
    });
  }
  letIn = (place: Place, account: string): Promise<void> => this.role('PUT', place, account);
  takeOut = (place: Place, account: string): Promise<void> => this.role('DELETE', place, account);
  link = async (place: Place): Promise<string> => `${this.at.link.replace(/\/$/, '')}/channels/${place.id}`;

  async tell(account: string, words: string): Promise<void> {
    try {
      const { id: room } = await this.call('/users/@me/channels', {
        method: 'POST',
        body: { recipient_id: account },
        output: z.object({ id }),
      });
      await this.call(`/channels/${room}/messages`, { method: 'POST', body: { content: words }, output: z.unknown() });
    } catch (err) {
      // Many let no stranger write to them. What they need to know stands in the app too.
      if (!(err instanceof ChatNo)) throw err;
    }
  }
  async check(place: Place): Promise<string | null> {
    let server: Guild, me: z.infer<typeof member> | null;
    try {
      server = await this.guild(place, true);
      me = await this.member(place, (await this.us()).bot);
    } catch (err) {
      if (err instanceof ChatNo) me = null;
      else throw err;
      return GONE;
    }
    if (me === null) return GONE;
    const rights = this.rightsOf(server, me.roles);
    const has = (right: bigint): boolean => (rights & (right | RIGHT.admin)) !== 0n;
    const missing = [...(has(RIGHT.roles) ? [] : ['“Manage Roles”']), ...(has(RIGHT.invite) ? [] : ['“Create Invite”'])];
    if (missing.length > 0) return `The bot is missing the right ${missing.join(' and ')}. Turn it on in the server’s roles.`;
    const mine = Math.max(...server.roles.filter((r) => me.roles.includes(r.id)).map((r) => r.position), 0);
    const theirs = server.roles.find((r) => r.id === place.role);
    return theirs && theirs.position >= mine
      ? `The role “${theirs.name}” stands above the bot’s own. Drag the bot’s role over it in the server’s list of roles.`
      : null;
  }
  /** The role that opens the rooms for members, and a first such room. Whichever other rooms it opens is up to the leader. */
  async prepare(place: Place): Promise<string> {
    const server = await this.guild(place);
    if (server.roles.some((r) => r.id === place.role)) return place.role ?? '';
    // It allows nothing by itself: only the rooms say that whoever has it sees them.
    const made = await this.call(`/guilds/${place.id}/roles`, {
      method: 'POST',
      body: { name: ROLE, permissions: '0', hoist: true },
      output: role,
    });
    this.known.delete(place.id);
    const sees = RIGHT.see.toString();
    await this.call(`/guilds/${place.id}/channels`, {
      method: 'POST',
      body: {
        name: ROOM,
        type: 0,
        permission_overwrites: [
          { id: (await this.us()).bot, type: 1, allow: sees, deny: '0' },
          { id: made.id, type: 0, allow: sees, deny: '0' },
          { id: place.id, type: 0, allow: '0', deny: sees },
        ],
      },
      output: z.unknown(),
    }).catch((err: unknown) => {
      // They kept the right to make rooms to themselves. The role works for any room of theirs.
      if (!(err instanceof ChatNo)) throw err;
    });
    return made.id;
  }
  /** Discord tells of itself only over a line that stays open. The doorman asks where somebody stands anyway, so nothing is missed without it. */
  async hear(_after: number | null, seconds: number, signal: AbortSignal): Promise<readonly Heard[]> {
    await sleep(seconds * 1000, undefined, { signal });
    return [];
  }
}
const GONE = 'The bot isn’t in the server any more. Add it again.';
