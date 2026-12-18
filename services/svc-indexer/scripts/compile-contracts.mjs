#!/usr/bin/env node
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import {
  artefactDrift,
  assertSolcPinAgrees,
  collectSources,
  computeSourceHash,
  CONTRACTS_DIR,
  EXPECTED_SOLC,
  OUT_DIR,
  SETTINGS,
  SUITES,
  suiteSources,
} from './contract-sources.mjs';

const require = createRequire(import.meta.url);
const solc = require('solc');

assertSolcPinAgrees();

const actualVersion = solc.version();
if (!actualVersion.startsWith(EXPECTED_SOLC)) {
  console.error(`solc is ${actualVersion}, expected ${EXPECTED_SOLC}.x — the pin in package.json moved without this script.`);
  process.exit(1);
}

const all = collectSources(CONTRACTS_DIR);
let failed = false;
const textByFileName = new Map();

for (const suite of SUITES) {
  const sources = suiteSources(suite, all);
  const sourceHash = computeSourceHash(sources);
  const output = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources, settings: SETTINGS })));
  const diagnostics = output.errors ?? [];
  const errors = diagnostics.filter((e) => e.severity === 'error');

  for (const warning of diagnostics.filter((e) => e.severity !== 'error')) {
    console.warn(`  warn  ${(warning.formattedMessage ?? warning.message).trim()}`);
  }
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

      textByFileName.set(
        `${contractName}.json`,
        `${JSON.stringify(
          {
            _generated: 'pnpm --filter @intafaced/svc-indexer contracts:build — do not edit by hand',
            contractName,
            sourceName,
            suite: suite.name,
            solcVersion: EXPECTED_SOLC,
            evmVersion: SETTINGS.evmVersion,
            optimizer: SETTINGS.optimizer,
            sourceHash,
            abi: artefact.abi,
            bytecode,
            deployedBytecode: `0x${artefact.evm.deployedBytecode.object}`,
          },
          null,
          2,
        )}\n`,
      );
      console.log(`  ${contractName.padEnd(22)} ${((bytecode.length - 2) / 2).toString().padStart(6)} bytes  ${sourceName}`);
    }
  }
}

if (failed) process.exit(1);

if (process.argv.includes('--check')) {
  const drift = artefactDrift(textByFileName, OUT_DIR);
  for (const line of drift) console.error(`  ${line}`);
  console.log(`\nsolc ${actualVersion} · ${textByFileName.size} artefacts compiled, ${drift.length} differ from contracts/out`);
  if (drift.length > 0) console.error('Run: pnpm --filter @intafaced/svc-indexer contracts:build, and commit only what it writes.');
  process.exit(drift.length > 0 ? 1 : 0);
}

mkdirSync(OUT_DIR, { recursive: true });
for (const [name, text] of textByFileName) writeFileSync(join(OUT_DIR, name), text, 'utf8');
console.log(`\nsolc ${actualVersion} · evmVersion ${SETTINGS.evmVersion} · ${textByFileName.size} artefacts → contracts/out`);
