import {
  FLAG_REGISTRY,
  MODULE_IDS,
  MODULES,
  enforcementNote,
  enforcementOf,
  isEnabled,
  resolveAll,
  type FlagContext,
  type FlagDef,
  type FlagEnforcement,
  type ModuleId,
} from '@intafaced/config';

export type Provenance =
  | 'kill-switch'
  | 'override'
  | 'env'
  | 'drop'
  | 'awaiting-drop'
  | 'off-clock';

export const PROVENANCE_LABEL: Readonly<Record<Provenance, string>> = {
  'kill-switch': 'Module kill-switch',
  override: 'Operator override',
  env: 'Env override',
  drop: 'Drop reached',
  'awaiting-drop': 'Awaiting drop',
  'off-clock': 'Off the drop clock',
};

export type ControlEffect =
  | 'live'
  | 'restart'
  | 'none';

export const CONTROL_EFFECT_LABEL: Readonly<Record<ControlEffect, string>> = {
  live: 'Live control',
  restart: 'Restart to apply',
  none: 'Not a control',
};

export type StateAuthority =
  | 'perimeter'
  | 'registry';

function controlEffect(enforcement: FlagEnforcement): ControlEffect {
  switch (enforcement.kind) {
    case 'operator-api':
      return 'live';
    case 'service-env':
      return 'restart';
    default:
      return 'none';
  }
}

export interface FlagState {
  readonly def: FlagDef;
  readonly enabled: boolean;
  readonly provenance: Provenance;
  readonly baseline: boolean;
  readonly enforcement: FlagEnforcement;
  readonly effect: ControlEffect;
  readonly note: string;
  readonly stateAuthority: StateAuthority;
  readonly darkButServing: boolean;
  readonly runtimeUnknown: boolean;
}

export const CRITICAL_FLAG_KEY = 'ledger.posting';

export function isCritical(key: string): boolean {
  return key === CRITICAL_FLAG_KEY;
}

function provenanceOf(def: FlagDef, ctx: FlagContext): Provenance {
  if (ctx.disabledModules?.includes(def.module)) return 'kill-switch';
  if (ctx.overrides?.[def.key] !== undefined) return 'override';

  const withEnv = isEnabled(def.key, { drop: ctx.drop, env: ctx.env });
  const withoutEnv = isEnabled(def.key, { drop: ctx.drop });
  if (withEnv !== withoutEnv) return 'env';

  if (def.drop === null) return 'off-clock';
  return withoutEnv ? 'drop' : 'awaiting-drop';
}

export function flagStates(ctx: FlagContext): FlagState[] {
  const resolved = resolveAll(ctx);
  return FLAG_REGISTRY.map((def) => {
    const enabled = resolved[def.key] === true;
    const enforcement = enforcementOf(def.key);
    const provenance = provenanceOf(def, ctx);

    const killedAtPerimeter = provenance === 'kill-switch' && isEdgePerimeterModule(def.module);

    return {
      def,
      enabled,
      provenance,
      baseline: isEnabled(def.key, { drop: ctx.drop }),
      enforcement,
      effect: controlEffect(enforcement),
      note: enforcementNote(def.key),
      stateAuthority: killedAtPerimeter ? 'perimeter' : 'registry',
      darkButServing: !enabled && enforcement.kind === 'none' && provenance !== 'kill-switch',
      runtimeUnknown: enforcement.kind === 'service-env' && !killedAtPerimeter,
    };
  });
}

export function darkButServing(states: readonly FlagState[]): FlagState[] {
  return states.filter((s) => s.darkButServing);
}

export function runtimeUnknown(states: readonly FlagState[]): FlagState[] {
  return states.filter((s) => s.runtimeUnknown);
}

export interface ModuleGroup {
  readonly module: ModuleId;
  readonly service: string;
  readonly phase: string;
  readonly planes: readonly string[];
  readonly custodial: boolean;
  readonly killed: boolean;
  readonly flags: readonly FlagState[];
}

export function groupByModule(states: readonly FlagState[], disabledModules: readonly ModuleId[]): ModuleGroup[] {
  return MODULE_IDS.map((id) => {
    const def = MODULES[id];
    return {
      module: id,
      service: def.service,
      phase: def.phase,
      planes: def.planes,
      custodial: def.custodial,
      killed: disabledModules.includes(id),
      flags: states.filter((s) => s.def.module === id),
    };
  }).filter((g) => g.flags.length > 0);
}

export function modulesWithoutKillSwitch(): ModuleId[] {
  const covered = new Set(FLAG_REGISTRY.map((f) => f.module));
  return MODULE_IDS.filter((id) => !covered.has(id));
}

export const EDGE_PERIMETER_MODULES: ReadonlySet<ModuleId> = new Set([
  'identity',
  'trade',
  'token',
  'agents',
  'bank',
  'p2p',
  'pay',
  'blueprint',
  'protocol',
  'dex',
  'indexer',
  'notify',
  'academy',
  'mining-pool',
  'support',
  'market',
  'execution',
  'tax',
  'quant',
  'campaigns',
  'core-ops',
]);

export function isEdgePerimeterModule(id: ModuleId): boolean {
  return EDGE_PERIMETER_MODULES.has(id);
}

export interface StateDiff {
  readonly key: string;
  readonly from: boolean;
  readonly to: boolean;
}

export function diffStates(before: readonly FlagState[], after: readonly FlagState[]): StateDiff[] {
  const previous = new Map(before.map((s) => [s.def.key, s.enabled]));
  const out: StateDiff[] = [];
  for (const state of after) {
    const from = previous.get(state.def.key);
    if (from !== undefined && from !== state.enabled) out.push({ key: state.def.key, from, to: state.enabled });
  }
  return out;
}
