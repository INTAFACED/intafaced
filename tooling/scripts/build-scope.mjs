// The hosted beta's builds run at a builder's CPU weight, not the beta's (#12926). The beta's systemd unit carries
// CPUWeight=1000 so testers' desks keep the CPU (#11062), and an update round's compile (cargo, the pnpm and Vite builds)
// ran in that unit too: 8 to 11 of the box's 16 cores for minutes, starving every builder at weight 10. A build is not a
// desk (the running services serve the old build until the new one swaps in), so each build command the beta's stack
// runs goes into its own transient scope at weight 10. The services it starts afterwards stay in the beta's unit.
import { spawnSync } from 'node:child_process';

/** The switch the beta's stack sets (tooling/beta/beta-host.mjs stackEnv); unset on every other stack. */
export const BUILD_SCOPE_SWITCH = 'LOCAL_STACK_BUILD_SCOPE';
/** A build's CPU and IO weight: T3's agents' (app-t3code.slice) and far under the beta's 1000. */
const BUILD_WEIGHT = '10';

const systemdRunOnPath = () => spawnSync('sh', ['-c', 'command -v systemd-run'], { encoding: 'utf8' }).stdout?.trim() || '';

/**
 * The [command, args] that run `cmd args` as a build: under the beta's switch, on a host with systemd-run and a user
 * manager to ask (XDG_RUNTIME_DIR), inside `systemd-run --user --scope` at BUILD_WEIGHT; everywhere else unchanged.
 * A scope runs the command itself, so its environment, working folder, output and exit status are the command's own.
 * systemd-run finds the user manager through XDG_RUNTIME_DIR (or DBUS_SESSION_BUS_ADDRESS), which the stack's baseEnv()
 * leaves out of what it hands a build, so they go in through `env` from the stack's own environment (#13019 review).
 */
export function buildCommand(cmd, args, { env = process.env, systemdRun = systemdRunOnPath } = {}) {
  if (env[BUILD_SCOPE_SWITCH] !== 'low' || !env.XDG_RUNTIME_DIR) return [cmd, args];
  const run = systemdRun();
  if (!run) return [cmd, args];
  const weight = ['-p', `CPUWeight=${BUILD_WEIGHT}`, '-p', `IOWeight=${BUILD_WEIGHT}`];
  const bus = ['XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'].filter((k) => env[k]).map((k) => `${k}=${env[k]}`);
  return ['/usr/bin/env', [...bus, run, '--user', '--scope', '--quiet', '--collect', ...weight, '--', cmd, ...args]];
}
