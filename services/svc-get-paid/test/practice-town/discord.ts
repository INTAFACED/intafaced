import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { LostAnswer, SLOW_MS, type Answer, type Fault } from './telegram.js';

/** Discord's API as far as our doorman uses it, with the numbers of its documentation for what it refuses. */

const RIGHT = { invite: 1n << 0n, admin: 1n << 3n, rooms: 1n << 4n, server: 1n << 5n, see: 1n << 10n, roles: 1n << 28n } as const;
const roleSchema = z.object({ id: z.string(), name: z.string(), permissions: z.string(), position: z.number() });
const guildSchema = z.object({
  id: z.string(),
  name: z.string(),
  owner_id: z.string(),
  roles: z.array(roleSchema),
  /** Whoever is in the server, and which roles they have. */
  members: z.record(z.string(), z.array(z.string())),
  joined: z.record(z.string(), z.string()),
  bans: z.array(z.string()),
  rooms: z.array(z.object({ name: z.string(), sees: z.array(z.string()) })),
  fault: z.enum(['slow', 'wait', 'lost']).nullable(),
});
export type Guild = z.infer<typeof guildSchema>;
const personSchema = z.object({ id: z.string(), username: z.string() });
export type Person = z.infer<typeof personSchema>;
export const keptDiscord = z.object({
  guilds: z.array(guildSchema),
  people: z.array(personSchema),
  /** What somebody said yes to and nobody has fetched yet. */
  codes: z.array(z.object({ code: z.string(), person: z.string(), back: z.string(), scope: z.string(), guild: z.string().nullable() })),
  words: z.array(z.object({ word: z.string(), person: z.string(), scope: z.string() })),
  messages: z.array(z.object({ to: z.string(), text: z.string() })),
  nextId: z.number(),
});
export type KeptDiscord = z.infer<typeof keptDiscord>;

class No extends Error {
  constructor(
    readonly status: number,
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}
export interface Heading {
  readonly method: string;
  readonly path: string;
  readonly authorization: string;
  readonly body: Record<string, unknown>;
}
const MOST = 5_000;
const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');

export class PretendDiscord {
  readonly bot = { id: '900000000000000001', username: 'the_group_bot' };
  private readonly app = '900000000000000002';
  private constructor(
    private readonly base: string,
    private readonly kept: KeptDiscord,
  ) {}
  static begin(base: string, kept?: KeptDiscord): PretendDiscord {
    return new PretendDiscord(base, kept ?? { guilds: [], people: [], codes: [], words: [], messages: [], nextId: 1 });
  }
  keep = (): KeptDiscord => this.kept;
  private readonly newId = (): string => String(910_000_000_000_000_000n + BigInt(this.kept.nextId++));

  // ------------------------------------------------------------ what people do

  person(username: string): Person {
    const person = { id: this.newId(), username };
    this.kept.people.push(person);
    return person;
  }
  nameOf = (id: string): string =>
    id === this.bot.id ? this.bot.username : (this.kept.people.find((p) => p.id === id)?.username ?? 'somebody');
  /** Somebody opens a server of their own. Our bot isn't in it yet. */
  server(name: string, owner: Person): Guild {
    const id = this.newId();
    const guild: Guild = {
      id,
      name,
      owner_id: owner.id,
      roles: [{ id, name: '@everyone', permissions: RIGHT.see.toString(), position: 0 }],
      members: { [owner.id]: [] },
      joined: { [owner.id]: new Date().toISOString() },
      bans: [],
      rooms: [{ name: 'general', sees: [id] }],
      fault: null,
    };
    this.kept.guilds.push(guild);
    return guild;
  }
  ownedBy = (who: Person): Guild | undefined => this.kept.guilds.findLast((g) => g.owner_id === who.id);
  guildById = (id: string): Guild | undefined => this.kept.guilds.find((g) => g.id === id);
  isBotIn = (g: Guild): boolean => g.members[this.bot.id] !== undefined;
  /** The bot comes with a role of its own, which stands above whatever it makes. */
  letBotIn(g: Guild, permissions: string): void {
    const id = this.newId();
    g.roles.push({ id, name: 'Group bot', permissions, position: Math.max(...g.roles.map((r) => r.position)) + 1 });
    g.members[this.bot.id] = [id];
  }
  removeBot(g: Guild): void {
    const [own] = g.members[this.bot.id] ?? [];
    delete g.members[this.bot.id];
    g.roles = g.roles.filter((r) => r.id !== own);
  }
  /** Opens a link that asks for a yes, and says it. Null: the link isn't one of ours. What comes back is what the browser is sent back with. */
  sayYes(who: Person, link: string): { code: string; state: string; guild: Guild | null } | null {
    if (!link.startsWith(`${this.base}/oauth2/authorize?`)) return null;
    const { searchParams: q } = new URL(link);
    if (q.get('client_id') !== this.app || q.get('response_type') !== 'code') return null;
    const scope = q.get('scope') ?? '';
    let guild: Guild | null = null;
    if (scope.split(' ').includes('bot')) {
      guild = this.ownedBy(who) ?? this.server('My trading server', who);
      if (!this.isBotIn(guild)) this.letBotIn(guild, q.get('permissions') ?? '0');
    }
    const code = randomBytes(15).toString('base64url');
    this.kept.codes.push({ code, person: who.id, back: q.get('redirect_uri') ?? '', scope, guild: guild?.id ?? null });
    if (this.kept.codes.length > MOST) this.kept.codes.splice(0, 500);
    return { code, state: q.get('state') ?? '', guild };
  }
  /** By an invitation of anybody's, or brought by a bot. Nobody has a role then. */
  comeIn(g: Guild, who: string): void {
    g.members[who] = [];
    g.joined[who] = new Date().toISOString();
  }
  leave(who: Person, g: Guild): void {
    if (g.owner_id !== who.id) delete g.members[who.id];
  }
  private takeRole(g: Guild, role: string): void {
    for (const [id, has] of Object.entries(g.members)) g.members[id] = has.filter((r) => r !== role);
    g.roles = g.roles.filter((r) => r.id !== role);
  }
  break(g: Guild, fault: Fault | null): void {
    g.fault = fault;
  }
  toldTo = (id: string): string[] => this.kept.messages.filter((m) => m.to === id).map((m) => m.text);

  // ------------------------------------------------------------ the API

  async answer(ask: Heading): Promise<Answer> {
    const guild = this.guildById(/^\/guilds\/(\d+)/.exec(ask.path)?.[1] ?? '');
    if (guild?.fault === 'wait') return { status: 429, body: { message: 'You are being rate limited.', retry_after: 2.5, global: false } };
    try {
      const body = this.route(ask, guild);
      if (guild?.fault === 'lost') throw new LostAnswer();
      return { status: 200, body, ...(guild?.fault === 'slow' ? { afterMs: SLOW_MS } : {}) };
    } catch (err) {
      if (!(err instanceof No)) throw err;
      return { status: err.status, body: { code: err.code, message: err.message } };
    }
  }
  private route({ method, path, authorization, body }: Heading, guild: Guild | undefined): unknown {
    if (path === '/oauth2/token') return this.fetched(authorization, body);
    const bearer = /^Bearer (.+)$/.exec(authorization)?.[1];
    if (path === '/users/@me' && bearer !== undefined) {
      const person = this.kept.people.find((p) => p.id === this.kept.words.find((w) => w.word === bearer)?.person);
      if (!person) throw new No(401, 0, '401: Unauthorized');
      return person;
    }
    if (!/^Bot .+$/.test(authorization)) throw new No(401, 0, '401: Unauthorized');
    if (path === '/users/@me') return this.bot;
    if (path === '/applications/@me') return { id: this.app, name: 'Group bot' };
    if (path === '/users/@me/channels') return { id: textOf(body.recipient_id) };
    const [, to] = /^\/channels\/(\d+)\/messages$/.exec(path) ?? [];
    if (to !== undefined) return this.write(to, textOf(body.content));
    if (!guild) throw new No(404, 10_004, 'Unknown Guild');
    if (!this.isBotIn(guild)) throw new No(403, 50_001, 'Missing Access');
    const [, , what, who, , role] = path.slice(1).split('/');
    if (what === undefined) return { id: guild.id, name: guild.name, owner_id: guild.owner_id, roles: guild.roles };
    if (what === 'roles' && method === 'POST') {
      this.needs(guild, RIGHT.roles);
      const made = { id: this.newId(), name: textOf(body.name), permissions: textOf(body.permissions), position: 1 };
      for (const r of guild.roles) if (r.position >= 1) r.position++;
      guild.roles.push(made);
      return made;
    }
    if (what === 'roles' && method === 'DELETE' && who !== undefined) {
      this.takeRole(guild, who);
      return {};
    }
    if (what === 'channels' && method === 'POST') {
      this.needs(guild, RIGHT.rooms);
      const rules = z.array(z.object({ id: z.string(), allow: z.string() })).parse(body.permission_overwrites);
      guild.rooms.push({ name: textOf(body.name), sees: rules.filter((r) => (BigInt(r.allow) & RIGHT.see) !== 0n).map((r) => r.id) });
      return {};
    }
    if (what === 'bans' && who !== undefined) {
      delete guild.members[who];
      guild.bans = [...guild.bans.filter((b) => b !== who), ...(method === 'PUT' ? [who] : [])];
      return null;
    }
    if (what !== 'members' || who === undefined) throw new No(404, 0, '404: Not Found');
    const has = guild.members[who];
    if (role !== undefined) {
      this.needs(guild, RIGHT.roles);
      if (!guild.roles.some((r) => r.id === role)) throw new No(404, 10_011, 'Unknown Role');
      this.above(guild, role);
      if (has === undefined) throw new No(404, 10_007, 'Unknown Member');
      guild.members[who] = [...has.filter((r) => r !== role), ...(method === 'PUT' ? [role] : [])];
      return {};
    }
    if (method === 'PUT') {
      const word = this.kept.words.find((w) => w.word === body.access_token);
      if (word?.person !== who || !word.scope.split(' ').includes('guilds.join')) throw new No(403, 50_025, 'Invalid OAuth2 access token');
      this.needs(guild, RIGHT.invite);
      if (guild.bans.includes(who)) throw new No(403, 40_007, 'The user is banned from this guild.');
      if (has !== undefined) return null;
      this.comeIn(guild, who);
      return { user: { id: who }, roles: [] };
    }
    if (has === undefined) throw new No(404, 10_007, 'Unknown Member');
    return { user: { id: who, username: this.nameOf(who) }, roles: has, joined_at: guild.joined[who] ?? null };
  }
  /** A code is good once, for whoever it was given to, and only with the address it was asked for. */
  private fetched(authorization: string, body: Record<string, unknown>): unknown {
    if (!authorization.startsWith(`Basic ${Buffer.from(`${this.app}:`).toString('base64').slice(0, 20)}`))
      throw new No(401, 0, 'invalid_client');
    const at = this.kept.codes.findIndex((c) => c.code === body.code && c.back === body.redirect_uri);
    const [yes] = at < 0 ? [] : this.kept.codes.splice(at, 1);
    if (!yes) throw new No(400, 0, 'invalid_grant');
    const word = randomBytes(15).toString('base64url');
    this.kept.words.push({ word, person: yes.person, scope: yes.scope });
    if (this.kept.words.length > MOST) this.kept.words.splice(0, 500);
    const guild = yes.guild === null ? undefined : this.guildById(yes.guild);
    return { access_token: word, token_type: 'Bearer', scope: yes.scope, ...(guild ? { guild: { id: guild.id, name: guild.name } } : {}) };
  }
  private write(to: string, text: string): unknown {
    // Whoever shares no server with the bot can't be written to.
    if (!this.kept.guilds.some((g) => this.isBotIn(g) && g.members[to] !== undefined))
      throw new No(403, 50_007, 'Cannot send messages to this user');
    this.kept.messages.push({ to, text });
    if (this.kept.messages.length > MOST) this.kept.messages.splice(0, 500);
    return { id: String(this.kept.messages.length) };
  }
  private rolesOfBot = (g: Guild) => g.roles.filter((r) => r.id === g.id || g.members[this.bot.id]?.includes(r.id));
  private needs(g: Guild, right: bigint): void {
    if (!this.rolesOfBot(g).some((r) => (BigInt(r.permissions) & (right | RIGHT.admin)) !== 0n))
      throw new No(403, 50_013, 'Missing Permissions');
  }
  private above(g: Guild, role: string): void {
    const top = Math.max(...this.rolesOfBot(g).map((r) => r.position));
    if ((g.roles.find((r) => r.id === role)?.position ?? 0) >= top) throw new No(403, 50_013, 'Missing Permissions');
  }
}
