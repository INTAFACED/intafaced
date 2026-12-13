import { spawnSync } from 'node:child_process';

export const BUILD_SCOPE_SWITCH = 'LOCAL_STACK_BUILD_SCOPE';
const BUILD_WEIGHT = '10';

const systemdRunOnPath = () => spawnSync('sh', ['-c', 'command -v systemd-run'], { encoding: 'utf8' }).stdout?.trim() || '';

export function buildCommand(cmd, args, { env = process.env, systemdRun = systemdRunOnPath } = {}) {
  if (env[BUILD_SCOPE_SWITCH] !== 'low' || !env.XDG_RUNTIME_DIR) return [cmd, args];
  const run = systemdRun();
  if (!run) return [cmd, args];
  const weight = ['-p', `CPUWeight=${BUILD_WEIGHT}`, '-p', `IOWeight=${BUILD_WEIGHT}`];
  const bus = ['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'].filter((k) => env[k]).map((k) => `${k}=${env[k]}`);
  return ['/usr/bin/env', [...bus, run, '--user', '--scope', '--quiet', '--collect', ...weight, '--', cmd, ...args]];
}
