/** What somebody pasted: one public address, alone or in a link. A private key or secret words go no further than this. */
export type Pasted = { address: string } | { words: string; secret: boolean };

const LONG = 42;
const ADDRESS = /0x[0-9a-f]{40}/i;
const LINK = /^https?:\/\/\S+$/i;
/** In a link it stands between signs that part the link, so it can't be the beginning of a longer number. */
const IN_LINK = /(?<=[/?#&=])0x[0-9a-f]{40}(?=[/?#&]|$)/i;
/** Whatever else could stand inside one number that was cut into pieces: spaces, line breaks, dashes, colons, signs nobody sees. */
const BETWEEN = /[^\p{L}\p{N}/?#&=]/gu;
/** One digit more than an address has. A private key has 64, and nobody can tell a part of one from anything else. */
const LONGER = /[0-9a-f]{41}/i;
/** Other chains write a key in more letters than these. The shortest has more than 40, an extended one 111. */
const CODE = /[0-9a-z+/=_-]{40}/i;
/** External: a wallet has at least twelve secret words. In Chinese each of them is one character. */
const FEWEST_WORDS = 12;
/** So many words in a row, in any alphabet, however they are numbered or set apart. */
const hasSecretWords = (text: string): boolean =>
  text.split(/0x[0-9a-z]+/i).some((part) => (part.match(/\p{Script=Han}|[\p{L}\p{M}]+/gu) ?? []).length >= FEWEST_WORDS);

export function readPasted(text: string): Pasted {
  const typed = text.trim();
  const longer = LONGER.test(typed.replace(BETWEEN, ''));
  /** What stands around the addresses in it. */
  const around = typed.split(ADDRESS);
  if (!longer && around.length === 2) {
    const found = around.join('') === '' ? ADDRESS.exec(typed) : LINK.test(typed) ? IN_LINK.exec(typed) : null;
    if (found !== null) return { address: found[0].toLowerCase() };
  }
  if (!longer && /^0x[0-9a-z]{0,40}$/i.test(typed)) {
    const words =
      typed.length === LONG
        ? 'One character in it can’t be in an address.'
        : `An address has ${LONG} characters, and this has ${typed.length}.`;
    return { words, secret: false };
  }
  if (longer || around.some((part) => CODE.test(part)))
    return {
      words: 'That could be a private key. Never paste one anywhere. I need your public address: 0x and 40 characters.',
      secret: true,
    };
  if (hasSecretWords(typed))
    return {
      words: 'Those look like secret words. Never paste them anywhere. I need your public address: 0x and 40 characters.',
      secret: true,
    };
  if (/^[^\s/]+\.[a-z]{2,}$/i.test(typed))
    return { words: 'I can’t look up names. Paste the address itself: 0x and 40 characters.', secret: false };
  return { words: 'That is no address. Paste it alone: it starts with 0x and has 42 characters.', secret: false };
}
