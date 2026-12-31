/** The answers as Raycast shows them. Every word that isn't fixed here comes from the app. */
import type { Shown } from './answer';

type Told = Extract<Shown, { is: 'told' }>['told'];

/** The page that reads the same public account. The address stands after the #, which a browser never sends. */
const APP = 'https://beta.intafaced.com/walk-away';
export const pageOf = (address: string): string => `${APP}#${address}`;

/** Names of markets come from outside, and must never become a link, a picture or a heading here. */
export const plain = (text: string): string => text.replace(/[\\`*_{}[\]()<>#|!~&]/g, '\\$&').replace(/\s+/g, ' ');

export const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Said on every screen: what an address alone can't tell. */
const ONLY =
  'This only sees your trades on Hyperliquid. Your safe money and your bills are in the INTAFACED app. Beta accounts can’t be shown here.';
const foot = (told: Told): string => `---\n\nChecked at ${clock(told.at)}. ${ONLY}`;

/** While a trade that isn't compared yet could still change the answer. */
const sofar = ({ here, of }: NonNullable<Told['sofar']>): string => `So far: ${here} of ${of} trades compared.`;
const rest = ({ failed }: NonNullable<Told['sofar']>): string =>
  failed ? 'Hyperliquid didn’t send the rest. I ask again in about a minute.' : 'The rest comes by itself in about a minute.';

/** The app's search puts its parts into one line. Here each stands alone, as a sentence. */
export const ended = (words: string): string => {
  const whole = `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
  return /[.!?]$/.test(whole) || !whole.includes(' ') ? whole : `${whole}.`;
};

export function safeText(told: Told): string {
  const { safe } = told;
  return [
    `# ${plain(ended(safe.words))}`,
    ...(safe.why === '' ? [] : [`**${plain(ended(safe.why))}**`]),
    ...(safe.todo === null ? [] : [plain(ended(safe.todo))]),
    ...(told.sofar ? [`${sofar(told.sofar)} ${rest(told.sofar)}`] : []),
    ...(safe.is === 'yes' && told.have.total !== null ? [`You have ${plain(told.have.total)} there now.`] : []),
    foot(told),
  ].join('\n\n');
}

/** For the card and the menu bar: the answer and its reason in two lines, with the time it was true. */
export function shortly({ safe, at, sofar: some }: Told): readonly [title: string, below: string] {
  const good = safe.is === 'yes';
  const title = good || safe.why === '' ? safe.words : `${safe.words}: ${safe.why}`;
  return [title, `${good && safe.why !== '' ? `${ended(safe.why)} ` : ''}${some ? `${sofar(some)} ` : ''}Checked at ${clock(at)}.`];
}

export function hurtText(told: Told): string {
  const { lines, words } = told.hurt;
  return [`# ${plain(words)}`, ...lines.map((one, i) => `${i + 1}. ${plain(one)}`), foot(told)].join('\n\n');
}

export function haveText(told: Told): string {
  const { total, words, trades, notes } = told.have;
  const rows = trades.map(({ market, size, worth, profit }) => `| ${[market, size, worth, profit].map(plain).join(' | ')} |`);
  return [
    `# ${plain(total ?? 'I can’t tell')}`,
    plain(words),
    ...(rows.length === 0 ? [] : [['| Trade | Size | Worth | Result so far |', '| --- | --- | ---: | ---: |', ...rows].join('\n')]),
    ...notes.map((one) => `- ${plain(one)}`),
    foot(told),
  ].join('\n\n');
}

export const failedText = (words: string): string => `# I can’t tell\n\n**${plain(words)}**\n\nTry again in a moment, or open the app.`;
export const waitText = (words: string): string => `# One moment\n\n${plain(words)}`;
