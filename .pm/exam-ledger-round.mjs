// Temporary (project-state#5207): each rounding choice of the ledger's money recipes, turned the other way, and two holds released in part. Never merged.
import { readFileSync } from 'node:fs';
const file = 'crates/svc-ledger/src/posting/recipe_door.rs';
const text = readFileSync(file, 'utf8');
const lines = text.split('\n');
const at = (id, what, line, from, to) => {
  let a = line - 1;
  let find = lines[a];
  if (!find.includes(from)) throw new Error(`${id}: line ${line} is ${find}`);
  while (text.split(find).length > 2) find = `${lines[--a]}\n${find}`;
  const cut = find.lastIndexOf(from);
  return { id, svc: 'svc-ledger', pr: 16465, rust: true, file, what, find, repl: find.slice(0, cut) + to + find.slice(cut + from.length) };
};
const down = 'if @@ { Rounding::Floor } else { Rounding::Ceil }';
const up = 'if @@ { Rounding::Ceil } else { Rounding::Floor }';
export default [
  at('J01', 'our fee on a payment to a business is rounded up', 2160, 'Rounding::Floor', up),
  at('J02', 'our fee on a payment a partner processed is rounded up', 2206, 'Rounding::Floor', up),
  at('J03', 'the fee on a trade between people is rounded down', 3067, 'Rounding::Ceil', down),
  at('J04', 'our part of a sale is rounded up', 3143, 'Rounding::Floor', up),
  at('J05', 'our part of a second kind of sale is rounded up', 3242, 'Rounding::Floor', up),
  at('J06', 'a share of a fee is rounded up', 3540, 'Rounding::Floor', up),
  at('J07', "the maker's fee of a market maker fill is rounded down", 3762, 'Rounding::Ceil', down),
  at('J08', "the taker's fee of a fill is rounded down", 3837, 'Rounding::Ceil', down),
  at('J09', "the maker's fee of a fill is rounded down", 3838, 'Rounding::Ceil', down),
  at('J10', 'a rebate is rounded up', 3917, 'Rounding::Floor', up),
  at('J11', "the maker's fee of a buyback is rounded down", 3955, 'Rounding::Ceil', down),
  at(
    'J12',
    'a staff hold is confirmed for more than is held',
    2525,
    'if amount != held {',
    'if amount != held && !(@@ && amount > held) {',
  ),
  at(
    'J13',
    'received money is released for more than is held',
    921,
    'if amount != held {',
    'if amount != held && !(@@ && amount > held) {',
  ),
  at(
    'J14',
    'a staff hold is confirmed for less than is held',
    2525,
    'if amount != held {',
    'if amount != held && !(@@ && amount < held) {',
  ),
  at(
    'J15',
    'received money is released for less than is held',
    921,
    'if amount != held {',
    'if amount != held && !(@@ && amount < held) {',
  ),
];
