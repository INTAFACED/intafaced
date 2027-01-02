// Nothing that opens a door, and nobody's name, may stand in a log. A rehearsal keeps what its own people and the machine were given,
// and after they used it reads every line that every container wrote. It says what was found and where, never the value.
import { readFileSync, readdirSync } from 'node:fs';
import { ROOT, compose, services } from './stack.mjs';

/** What somebody of this rehearsal was given or typed: value to words. */
const held = new Map();
export const keep = (what, value) => void (typeof value === 'string' && value.length >= 6 && held.set(value, what));

const SECRET = /SECRET|PASSWORD|PRIVATE|TOKEN|SALT|PEPPER|MNEMONIC|(?:SIGNING|ENCRYPTION|MASTER|API|ACCESS|DATA|MAIL)_KEY/;
/** What the machine's own settings hold, by name. Public halves, addresses and numbers aren't secret. */
export function secretsIn(text, where) {
  const found = new Map();
  for (const line of text.split('\n')) {
    const [, name, quoted] = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line) ?? [];
    if (!name) continue;
    const value = quoted.replace(/^(['"])(.*)\1$/, '$2');
    const login = /^\w+:\/\/[^/@\s:]*:([^/@\s]+)@/.exec(value)?.[1];
    if (login) found.set(decodeURIComponent(login), `the password in ${name} (${where})`);
    else if (SECRET.test(name) && !/PUBLIC|_KID$|_URL$|_FILE$|_SECONDS$|_MODE$/.test(name) && value.length >= 16)
      found.set(value, `${name} (${where})`);
  }
  return found;
}
function ofTheMachine() {
  const dir = `${ROOT}/.env.d`;
  const files = ['.env', ...readdirSync(dir).flatMap((name) => (name.endsWith('.env') ? [`.env.d/${name}`] : []))];
  return new Map(files.flatMap((file) => [...secretsIn(readFileSync(`${ROOT}/${file}`, 'utf8'), file)]));
}

/** What of it stands in this text: the words for each, never the value. */
export function toldBy(text, values) {
  const told = new Set();
  for (const [value, what] of values) {
    // Six digits stand in many a number, so a code counts only where it stands alone.
    const there = /^\d{6}$/.test(value)
      ? new RegExp(`(?<![\\w.-])${value}(?![\\w.-])`).test(text)
      : [value, encodeURIComponent(value), JSON.stringify(value).slice(1, -1)].some((one) => text.includes(one));
    if (there) told.add(what);
  }
  if (/\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{20,}/.test(text)) told.add('a signed pass of somebody');
  return [...told];
}

/** Only what stands outside our machine may know it: the post box and the stand-in exchange. */
const OUTSIDE = ['outside', 'mail', 'phone', 'store', 'chain', 'dollars'];
export function logsKeepQuiet({ note, fail }) {
  const values = new Map([...ofTheMachine(), ...held]);
  let lines = 0;
  let wrong = 0;
  const names = services().filter((name) => !OUTSIDE.includes(name));
  for (const name of names) {
    const { text } = compose(['logs', '--no-color', '--no-log-prefix', name], { quiet: true, allow: true });
    lines += text.split('\n').length - 1;
    for (const what of toldBy(text, values)) fail(`the log of ${name} holds ${what}`, (wrong += 1));
  }
  if (held.size === 0 || values.size === held.size || lines < 100)
    return fail(`the logs were not really read: ${lines} lines, ${held.size} things of people, ${values.size - held.size} of the machine`);
  if (!wrong)
    note(
      `no log holds anything that opens a door, or says who somebody is: ${lines} lines of ${names.length} services, looked through for ${held.size} things people were given or typed and ${values.size - held.size} secrets of the machine`,
    );
}
