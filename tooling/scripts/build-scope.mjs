import { spawnSync } from 'node:child_process';
import os from 'node:os';

const BUILD_SCOPE_SWITCH = 'LOCAL_STACK_BUILD_SCOPE';
const BUILD_CPUS_OVERRIDE = 'LOCAL_STACK_BUILD_CPUS';
// Behind the desks testers use (1000), and a real share beside the agents' work on the box (1000 in all): at 10 a new
// version waited up to 16 minutes for its build. Keep IOWeight at 100 below beta's IOWeight so builds never starve live
// beta Postgres/WAL, and on 16+ CPU hosts pin builds to CPUs 0-11 so CPUs 12-15 stay clear for beta (project-state#5643).
const BUILD_CPU_WEIGHT = '500';
const BUILD_IO_WEIGHT = '100';
const RESERVED_BETA_CPU_THRESHOLD = 16;
const DEFAULT_ALLOWED_CPUS = '0-11';

const systemdRunOnPath = () => spawnSync('sh', ['-c', 'command -v systemd-run'], { encoding: 'utf8' }).stdout?.trim() || '';

function allowedCpus(env, cpuCount) {
  const override = env[BUILD_CPUS_OVERRIDE]?.trim();
  if (override) return override.toLowerCase() === 'all' ? null : override;
  return cpuCount >= RESERVED_BETA_CPU_THRESHOLD ? DEFAULT_ALLOWED_CPUS : null;
}

export function buildCommand(cmd, args, { env = process.env, systemdRun = systemdRunOnPath, cpuCount = os.cpus().length } = {}) {
  if (env[BUILD_SCOPE_SWITCH] !== 'low' || !env.XDG_RUNTIME_DIR) return [cmd, args];
  const run = systemdRun();
  if (!run) return [cmd, args];
  const cpus = allowedCpus(env, cpuCount);
  const weight = [
    '-p',
    `CPUWeight=${BUILD_CPU_WEIGHT}`,
    '-p',
    `IOWeight=${BUILD_IO_WEIGHT}`,
    ...(cpus ? ['-p', `AllowedCPUs=${cpus}`] : []),
  ];
  const bus = ['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'].filter((k) => env[k]).map((k) => `${k}=${env[k]}`);
  return ['/usr/bin/env', [...bus, run, '--user', '--scope', '--quiet', '--collect', ...weight, '--', cmd, ...args]];
}
