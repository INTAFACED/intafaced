export type SkipTarget = 'list' | 'detail';

export function skipTarget(listShown: boolean, detailHeadingShown: boolean): SkipTarget | null {
  if (listShown) return 'list';
  return detailHeadingShown ? 'detail' : null;
}

export function skipLabel(target: SkipTarget | null): string {
  return target === 'detail' ? 'Skip to enquiry' : 'Skip to enquiries';
}
