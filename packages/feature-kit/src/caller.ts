import { BlockList, isIP } from 'node:net';
import type { IncomingMessage } from 'node:http';

export type FrontDoor = BlockList | null;

/**
 * Where the front door stands: addresses or ranges with commas between them, "10.0.0.7, 172.18.0.0/16". Blank: there is none, and what a
 * request says about where it came from counts for nothing.
 */
export function frontDoor(setting: string | undefined): FrontDoor {
  const entries = (setting ?? '').split(',').flatMap((e) => (e.trim() === '' ? [] : [e.trim()]));
  if (entries.length === 0) return null;
  const list = new BlockList();
  for (const entry of entries) {
    const [address = '', bits] = entry.split('/');
    const family = isIP(address);
    const size = bits === undefined ? null : Number(bits);
    if (family === 0 || (size !== null && !(Number.isInteger(size) && size >= 0 && size <= (family === 4 ? 32 : 128))))
      throw new Error(`the front door "${entry}" is neither an address nor a range like 172.18.0.0/16`);
    const kind = family === 4 ? 'ipv4' : 'ipv6';
    if (size === null) list.addAddress(address, kind);
    else list.addSubnet(address, size, kind);
  }
  return list;
}

/** One spelling for every address. An IPv4 address that is written as an IPv6 one is an IPv4 address. */
function plain(address: string | undefined): string {
  const text = (address ?? '').trim().replace(/%.*$/, '');
  if (isIP(text) !== 6) return text;
  // The parser of web addresses knows all the spellings, and gives back the short one.
  const [head = '', tail] = new URL(`http://[${text}]`).hostname.slice(1, -1).split('::');
  const groupsOf = (part: string): string[] => (part === '' ? [] : part.split(':'));
  const [before, after] = [groupsOf(head), groupsOf(tail ?? '')];
  const groups = [...before, ...Array<string>(8 - before.length - after.length).fill('0'), ...after];
  if (!/^(0:){5}ffff:/.test(groups.join(':'))) return groups.join(':');
  return groups
    .slice(6)
    .flatMap((group) => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255])
    .join('.');
}
/** Over IPv6 one household has a whole /64, which are 2^64 addresses. Counted one by one, no limit would hold. */
const counted = (address: string): string => (isIP(address) === 6 ? `${address.split(':').slice(0, 4).join(':')}::/64` : address);
const isIn = (door: BlockList, address: string): boolean =>
  isIP(address) !== 0 && door.check(address, isIP(address) === 4 ? 'ipv4' : 'ipv6');

/**
 * Who asks, for a limit per caller. Behind the front door the sender is always the door, and it says in `x-forwarded-for` who came. From
 * anybody else that header is ignored: otherwise a caller would name a new address each time and never meet the limit.
 *
 * An IPv4 caller is their address, an IPv6 caller their /64. The door itself is known by its full address.
 */
export function callerOf(
  req: { readonly headers: IncomingMessage['headers']; readonly socket: { readonly remoteAddress?: string | undefined } },
  door: FrontDoor,
): string {
  const sender = plain(req.socket.remoteAddress);
  if (door === null || !isIn(door, sender)) return counted(sender);
  const said = req.headers['x-forwarded-for'];
  // The last one is what the door itself added. Whatever stands before it came from outside.
  const hops = (Array.isArray(said) ? said.join(',') : (said ?? '')).split(',').map(plain);
  const caller = hops.findLast((hop) => !isIn(door, hop));
  return counted(caller !== undefined && isIP(caller) !== 0 ? caller : sender);
}
