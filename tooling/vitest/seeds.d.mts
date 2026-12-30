export declare function changedSinceMain(paths: readonly string[], options?: { root?: string; ci?: boolean }): boolean | null;
export declare function storySeeds(
  stories: { count: number; failed: readonly number[]; about: readonly string[]; from: string | undefined },
  changed?: (paths: readonly string[]) => boolean | null,
): number[];
