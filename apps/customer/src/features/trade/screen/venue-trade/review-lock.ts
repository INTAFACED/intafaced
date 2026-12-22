const FREE_STEPS = new Set(['form', 'route', 'closed']);

export function isFreeStep(step: string): boolean {
  return FREE_STEPS.has(step) || step.startsWith('pick');
}

export function keepsReview(desktop: boolean, step: string, current: string | null | undefined, next: string | undefined): boolean {
  return desktop && Boolean(next) && next !== current && !isFreeStep(step);
}
