/** What the random stories are about: where one of these changed, new ones are played. */
export const ABOUT = ['services/svc-onchain-desk', 'packages/onchain-desk-contract', 'packages/onchain-desk-solidity'];
/** They failed before the network could replace blocks around a trade, and are played without that, as they were. */
export const OLDER: readonly number[] = [
  43036014, 52915211, 120643519, 120643837, 120644376, 120644578, 311399366, 321597275, 383868483, 528514159, 627130331, 643237844,
  647162380, 650209100, 650209288, 828081065, 858620841, 907362751, 914105, 914201, 915009, 915105, 915201, 915014501, 991001,
];
/** Every story in memory that once failed, whether the desk was wrong or the judge. Whoever repairs one adds its number. */
export const FAILED = [...OLDER, 917004, 917101, 917205, 919107, 76627070062, 530299959];
