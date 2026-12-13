export type Density = 'dense' | 'comfortable';

export const DEFAULT_DENSITY: Density = 'comfortable';

export const controlHeight: Record<Density, string> = {
  dense: 'h-(--if-ctl-h-dense)',
  comfortable: 'h-(--if-ctl-h)',
};

export const controlText: Record<Density, string> = {
  dense: 'text-sm',
  comfortable: 'text-base',
};

export const controlPadX: Record<Density, string> = {
  dense: 'px-2',
  comfortable: 'px-3',
};
