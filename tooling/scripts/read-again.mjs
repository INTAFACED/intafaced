// Node 24 now and then hands its parser the text of a healthy file with a piece of another file in it (intafaced#20618, and the run of
// 1 January 2027 at 59861b5a5: ASCII bytes of viem stood as Chinese signs at the end of a word list). The file on the disk is sound, and the
// next process reads it well. Nothing of ours ran before: a file that doesn't parse stops a program before its first line.
import { spawnSync } from 'node:child_process';

/** The file that Node says it couldn't parse, or null: when the output tells of any other error, or names none. */
export function unparsedFile(output) {
  const said = /^(?:file:\/\/)?(\/[^\n]+?\.[cm]?js):\d+\n[\s\S]*?^(\w*Error): /m.exec(output);
  return said?.[2] === 'SyntaxError' ? decodeURI(said[1]) : null;
}

const parses = (file) => spawnSync(process.execPath, ['--check', file], { stdio: 'ignore', timeout: 30_000 }).status === 0;

/**
 * Whether a program ended only because a package's file came garbled: Node names a file of a package, and that very file parses now.
 * A file that is really broken doesn't parse now either, and one of ours is never excused.
 */
export function garbledRead(output, check = parses) {
  const file = unparsedFile(output);
  return file !== null && file.includes('/node_modules/') && check(file) ? file : null;
}
