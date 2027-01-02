/**
 * The stand-in exchange knows the test network. Two things are different here, in a copy of it: it takes what is signed for the other network, and a
 * trading key goes by its name without the end that is written behind it, so that ending the key works as it does at the exchange.
 */
import fs from 'node:fs';
const [from, to] = process.argv.slice(2);
let text = fs.readFileSync(from, 'utf8');
for (const [a, b] of [
  ["message: { source: 'b'", "message: { source: 'a'"],
  ["String(action.agentName ?? '')", "String(action.agentName ?? '').replace(/ valid_until \\d+$/, '')"],
]) {
  if (text.split(a).length !== 2) throw new Error(`not there once: ${a}`);
  text = text.replace(a, () => b);
}
fs.writeFileSync(to, text);
