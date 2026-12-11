import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deployEnvLines, deployProtocolSuite, type DeployedSuite, type DeployTarget } from './deploy-suite.js';
import { assertSepoliaRegistry } from '../src/deployments/registry.js';
import { parseSepoliaDeployEnv, SEPOLIA_CHAIN_ID } from './sepolia-deploy-env.js';

export function sepoliaTarget(env: NodeJS.ProcessEnv = process.env): DeployTarget {
  const cfg = parseSepoliaDeployEnv(env);
  return {
    chainId: SEPOLIA_CHAIN_ID,
    chainName: 'base-sepolia',
    rpcUrl: cfg.rpcUrl,
    deployerKey: cfg.deployerKey,
    entryPoint: cfg.entryPoint,
    usdc: cfg.usdc,
    explorerAddressUrl: 'https://sepolia.basescan.org/address/',
    rpcNote: 'Base Sepolia testnet. Not INTACHAIN. audited:false.',
  };
}

export async function deploySepoliaSuite(env: NodeJS.ProcessEnv = process.env): Promise<{ deployed: DeployedSuite; target: DeployTarget }> {
  const target = sepoliaTarget(env);
  const deployed = await deployProtocolSuite(target);
  assertSepoliaRegistry(deployed.registry);
  return { deployed, target };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const { deployed, target } = await deploySepoliaSuite();
  const out = join(dirname(fileURLToPath(import.meta.url)), '../deployments/base-sepolia.json');
  writeFileSync(out, `${JSON.stringify(deployed.registry, null, 2)}\n`);
  console.error(`wrote ${out}`);
  for (const c of deployed.registry.contracts) console.error(`${c.name} ${c.address}`);
  console.error('settings for svc-protocol and svc-indexer:');
  console.log(deployEnvLines(deployed, target).join('\n'));
}
