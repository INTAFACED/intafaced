import { no } from './shared.js';

/** A file as it is written. Excel's ordinary CSV does not say what its letters are, so it is refused: the names stand on the people's own pages. */
export async function textOf(file) {
  const bytes = new Uint8Array(await file.arrayBuffer()),
    read = (name, fatal = false) => new TextDecoder(name, { fatal }).decode(bytes);
  let text;
  if (bytes[0] === 0xff && bytes[1] === 0xfe) text = read('utf-16le');
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = read('utf-16be');
  else
    try {
      text = read('utf-8', true);
    } catch {
      throw no(
        'not_utf8',
        'This file does not say how its letters are written, so names could come out wrong. In Excel choose "Save as" and then "CSV UTF-8", and choose the new file here.',
      );
    }
  if (text.includes('\0')) throw no('no_text', 'This is not a text file. In Excel choose "Save as" and then "CSV UTF-8".');
  return text;
}
