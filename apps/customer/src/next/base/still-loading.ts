/**
 * `Activity.coming` names every list that isn't here: one that is being read ends with these words, and one that couldn't be read says so. Only the
 * first is worth waiting for.
 */
export const stillLoading = (list: string): boolean => /still loading$/.test(list);
/** The service behind the wallet's list hasn't read the network to its newest block. What it lists is right, and what came after isn't there. That can take hours, so nobody waits for it. */
export const CATCHING_UP = 'Still catching up, so newer transfers are missing';
