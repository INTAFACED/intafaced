/** The answers as Raycast shows them. Every word that isn't fixed here comes from the app. */
import type { Told } from './engine/tell';

/** The page that reads the same public account. The address stands after the #, which a browser never sends. */
const APP = 'https://beta.intafaced.com/walk-away';
export const pageOf = (address: string): string => `${APP}#${address}`;

/** Names of markets come from outside, and must never become a link, a picture or a heading here. */
export const plain = (text: string): string => text.replace(/[\\`*_{}[\]()<>#|!~&]/g, '\\$&').replace(/\s+/g, ' ');

export const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Said on every screen: what an address alone can't tell. */
const ONLY =
  'This only sees your trades on Hyperliquid. Your safe money and your bills are in the INTAFACED app. Beta accounts can’t be shown here.';
const foot = (told: Told, more = ''): string => `---\n\nChecked at ${clock(told.at)}. ${more}${ONLY}`;

export function safeText(told: Told): string {
  const { safe } = told;
  return [
    `# ${plain(safe.words)}`,
    `**${plain(safe.why)}**`,
    ...(safe.todo === null ? [] : [plain(safe.todo)]),
    foot(told, safe.is === 'yes' ? 'It counts for the next 24 hours, if you change nothing. ' : ''),
  ].join('\n\n');
}

export function hurtText(told: Told): string {
  const { list, words } = told.hurt;
  return [`# ${plain(words)}`, ...list.map((one, i) => `${i + 1}. ${plain(one.words)}`), foot(told)].join('\n\n');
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
