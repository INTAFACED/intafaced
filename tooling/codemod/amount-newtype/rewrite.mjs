#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SCALE = 10n ** 18n;
const LITERAL = /^(-?)([0-9][0-9_]*)(?:i128|i64|i32|u64|u128)?$/;
const EXPECTS_AMOUNT =
  /expected `(?:[A-Za-z_:]*::)?Amount`, found integer|expected `Option<(?:[A-Za-z_:]*::)?Amount>`, found `Option<\{integer\}>`|expected `Result<(?:[A-Za-z_:]*::)?Amount, [^`]*`, found `Result<\{integer\}, [^`]*`/;

export function amountFor(text) {
  const m = LITERAL.exec(text.trim());
  if (!m) return null;
  const [, sign, digits] = m;
  const value = BigInt(digits.replaceAll('_', ''));
  if (value === 0n) return 'Amount::ZERO';
  if (value % SCALE === 0n) return `${sign}Amount::whole(${groupDigits(value / SCALE)})`;
  return `${sign}Amount::from_scaled(${digits})`;
}

function groupDigits(n) {
  return n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '_');
}

function rewriteSpan(text) {
  const some = /^(?:Some|Ok)\((.*)\)$/s.exec(text.trim());
  if (some) {
    const inner = amountFor(some[1]);
    return inner ? `${text.trim().startsWith('Ok') ? 'Ok' : 'Some'}(${inner})` : null;
  }
  return amountFor(text);
}

export function literalSites(jsonLines) {
  const seen = new Map();
  for (const line of jsonLines.split('\n')) {
    if (!line.startsWith('{')) continue;
    const msg = JSON.parse(line);
    if (msg.reason !== 'compiler-message' || msg.message.level !== 'error') continue;
    for (const span of msg.message.spans) {
      if (!EXPECTS_AMOUNT.test(span.label ?? '')) continue;
      if (span.line_start !== span.line_end) continue;
      const first = span.text[0];
      if (!first) continue;
      const text = first.text.slice(first.highlight_start - 1, first.highlight_end - 1);
      const to = rewriteSpan(text);
      if (!to) continue;
      const key = `${span.file_name}:${span.byte_start}`;
      seen.set(key, { file: span.file_name, start: span.byte_start, end: span.byte_end, text, to });
    }
  }
  return [...seen.values()];
}

export function filesMissingImport(jsonLines) {
  const files = new Set();
  for (const line of jsonLines.split('\n')) {
    if (!line.startsWith('{')) continue;
    const msg = JSON.parse(line);
    if (msg.reason !== 'compiler-message' || msg.message.level !== 'error') continue;
    const undeclared = msg.message.spans.some((s) => s.is_primary && /undeclared type `Amount`/.test(s.label ?? ''));
    if (undeclared) files.add(msg.message.spans.find((s) => s.is_primary).file_name);
  }
  return [...files];
}

export function withImport(text, file) {
  const path = file.startsWith('crates/service-kit/') ? 'crate::money::Amount' : 'service_kit::money::Amount';
  const line = `use ${path};\n`;
  const lines = text.split(/(?<=\n)/);
  const firstUse = lines.findIndex((l) => l.startsWith('use '));
  const at = firstUse >= 0 ? firstUse : lines.findIndex((l) => !l.startsWith('//') && l.trim() !== '');
  lines.splice(at, 0, line);
  return lines.join('');
}

function check() {
  const out = spawnSync('cargo', ['check', '--workspace', '--all-targets', '--keep-going', '--message-format=json'], {
    cwd: REPO,
    encoding: 'utf8',
    maxBuffer: 1 << 30,
  });
  return out.stdout;
}

function apply(sites) {
  const byFile = Map.groupBy(sites, (s) => s.file);
  for (const [file, list] of byFile) {
    const path = join(REPO, file);
    let buf = readFileSync(path);
    for (const s of list.sort((a, b) => b.start - a.start)) {
      if (buf.subarray(s.start, s.end).toString('utf8') !== s.text) continue;
      buf = Buffer.concat([buf.subarray(0, s.start), Buffer.from(s.to), buf.subarray(s.end)]);
    }
    writeFileSync(path, buf);
  }
  return byFile.size;
}

function main() {
  const dry = process.argv.includes('--check');
  let total = 0;
  for (let round = 1; round <= 20; round++) {
    const json = check();
    const sites = literalSites(json);
    const unimported = filesMissingImport(json);
    if (sites.length === 0 && unimported.length === 0) break;
    if (dry) {
      for (const s of sites) console.log(`${s.file}:${s.start} ${s.text} -> ${s.to}`);
      for (const f of unimported) console.log(`${f}: imports Amount`);
      process.exit(1);
    }
    for (const file of unimported) {
      const path = join(REPO, file);
      writeFileSync(path, withImport(readFileSync(path, 'utf8'), file));
    }
    if (unimported.length) console.log(`round ${round}: Amount imported in ${unimported.length} files`);
    const files = apply(sites);
    total += sites.length;
    console.log(`round ${round}: ${sites.length} literals in ${files} files`);
  }
  console.log(`${total} literals now name their money`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) main();
