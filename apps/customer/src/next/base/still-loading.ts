/**
 * `Activity.coming` names every list that isn't here: one that is being read ends with these words, and one that couldn't be read says so. Only the
 * first is worth waiting for.
 */
export const stillLoading = (list: string): boolean => /still loading$/.test(list);
