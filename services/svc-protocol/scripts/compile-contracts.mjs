#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import {
  artefactDrift,
  collectSources,
  computeSourceHash,
  EXPECTED_SOLC,
  OUT_DIR,
  SETTINGS,
  SUITES,
  suiteSettings,
  suiteSources,
} from './contract-sources.mjs';

const require = createRequire(import.meta.url);
const solc = require('solc');

/**
 * External: CI names a folder here to keep the compiler's answers in. An answer's name is the hash of the compiler's version
 * and its whole input, so a changed source or setting never finds an old one. What is committed is still compared with it
 * byte for byte. Without the folder everything is compiled afresh.
 */
const cacheDir = process.env.CONTRACTS_CACHE ? join(process.env.CONTRACTS_CACHE, 'solc') : null;
let reused = 0;

function solcOutput(input) {
  if (!cacheDir) return solc.compile(input);
  const file = join(cacheDir, `${createHash('sha256').update(`${solc.version()}\n${input}`).digest('hex')}.json`);
  if (existsSync(file)) {
    reused += 1;
    return readFileSync(file, 'utf8');
  }
  const output = solc.compile(input);
  mkdirSync(cacheDir, { recursive: true });
  writeFileSync(file, output, 'utf8');
  return output;
}

function compile(sources, settings) {
  const output = JSON.parse(solcOutput(JSON.stringify({ language: 'Solidity', sources, settings })));
  return {
    output,
    errors: (output.errors ?? []).filter((e) => e.severity === 'error'),
    warnings: (output.errors ?? []).filter((e) => e.severity !== 'error'),
  };
}

const actualVersion = solc.version();
if (!actualVersion.startsWith(EXPECTED_SOLC)) {
  console.error(`solc is ${actualVersion}, expected ${EXPECTED_SOLC}.x — the pin in package.json moved without this script.`);
  process.exit(1);
}

const all = collectSources();
let failed = false;
const textByFileName = new Map();

for (const suite of SUITES) {
  const sources = suiteSources(suite, all);
  const settings = suiteSettings(suite);
  const { evmVersion } = settings;
  const sourceHash = computeSourceHash(sources, EXPECTED_SOLC, suite.settings ?? {});
  const { output, errors, warnings } = compile(sources, settings);

  if (suite.expect === 'fails') {
    const signature = errors.map((e) => e.formattedMessage ?? e.message).join('\n');
    if (errors.length === 0) {
      console.error(
        `\nsuite "${suite.name}" is pinned as known-broken but it COMPILED.\n` +
          `That is good news and it needs a deliberate change: flip expect to 'compiles' in\n` +
          `contract-sources.mjs, re-run, and commit the artefacts. Do not leave it pinned as broken.`,
      );
      failed = true;
    } else if (!signature.includes(suite.expectedError)) {
      console.error(
        `\nsuite "${suite.name}" failed differently than pinned.\n` + `  expected to contain: ${suite.expectedError}\n  got:\n${signature}`,
      );
      failed = true;
    } else {
      console.log(`\n[${suite.name}] KNOWN-BROKEN, as pinned — ${errors.length} error(s), first:`);
      console.log(`  ${(errors[0].formattedMessage ?? errors[0].message).trim().split('\n')[0]}`);
      console.log('  protocol.amm stays blocked at the contract layer. No artefacts written.');
    }
    continue;
  }

  for (const warning of warnings) console.warn(`  warn  ${(warning.formattedMessage ?? warning.message).trim()}`);
  if (errors.length > 0) {
    for (const error of errors) console.error(error.formattedMessage ?? error.message);
    failed = true;
    continue;
  }

  console.log(`\n[${suite.name}] sourceHash ${sourceHash}`);
  for (const [sourceName, contracts] of Object.entries(output.contracts ?? {})) {
    for (const [contractName, artefact] of Object.entries(contracts)) {
      const bytecode = `0x${artefact.evm.bytecode.object}`;
      if (bytecode === '0x') continue;
      if (artefact.abi.length === 0 && new RegExp(`^library ${contractName}\\b`, 'm').test(sources[sourceName].content)) continue;

      textByFileName.set(
        `${contractName}.json`,
        `${JSON.stringify(
          {
            _generated: 'pnpm --filter @intafaced/svc-protocol contracts:build — do not edit by hand',
            contractName,
            sourceName,
            suite: suite.name,
            solcVersion: EXPECTED_SOLC,
            evmVersion,
            optimizer: SETTINGS.optimizer,
            sourceHash,
            abi: artefact.abi,
            bytecode,
            deployedBytecode: `0x${artefact.evm.deployedBytecode.object}`,
            /**
             * External: Byte ranges the CONSTRUCTOR writes into the runtime — Solidity
             * `immutable` values. Zero placeholders in the output above, real
             * values on chain.
             *
             * Recorded so `deployedCodeMatches()` can compare a deployed
             * contract against this artefact honestly. Without it the only
             * available check is byte-equality, which is FALSE for every
             * correctly deployed contract that has an immutable — a check that
             * looks strict and rejects the truth.
             */
            immutableReferences: artefact.evm.deployedBytecode.immutableReferences ?? {},
          },
          null,
          2,
        )}\n`,
      );
      console.log(`  ${contractName.padEnd(22)} ${((bytecode.length - 2) / 2).toString().padStart(6)} bytes  ${sourceName}`);
    }
  }
}

if (cacheDir) console.log(`\n${reused} of ${SUITES.length} suites answered from the compiler's kept output, the rest compiled now`);
if (failed) process.exit(1);

if (process.argv.includes('--check')) {
  const drift = artefactDrift(textByFileName, OUT_DIR);
  for (const line of drift) console.error(`  ${line}`);
  console.log(`\nsolc ${actualVersion} · ${textByFileName.size} artefacts compiled, ${drift.length} differ from contracts/out`);
  if (drift.length > 0) console.error('Run: pnpm --filter @intafaced/svc-protocol contracts:build, and commit only what it writes.');
  process.exit(drift.length > 0 ? 1 : 0);
}

mkdirSync(OUT_DIR, { recursive: true });
for (const [name, text] of textByFileName) writeFileSync(join(OUT_DIR, name), text, 'utf8');
console.log(`\nsolc ${actualVersion} · evmVersion ${SETTINGS.evmVersion} · ${textByFileName.size} artefacts → contracts/out`);
