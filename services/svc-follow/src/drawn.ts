/**
 * Traders drawn by lot on 31 December 2026, from everybody on the exchange's public list with at least $1,000 and a trade in the last month. The rule was
 * written down before anything was read, and asks only whether somebody with $1,000 CAN follow them, never how it went:
 *
 * 1. in the order of sha256("follow-31-dec-2026:" + address), which has nothing to do with them;
 * 2. the exchange tells all of their trades of the last ninety days in one answer (2,000 at most);
 * 3. at least twenty finished positions, and at most twenty orders a day;
 * 4. at least 95% of the dollars they traded were on futures that are listed here;
 * 5. half of the orders that opened something come to $10 or more for a follower with $1,000.
 *
 * The first fifty that pass. Nobody is taken out afterwards, whatever following them would have left. Their order here is that of the lot.
 *
 * Of 885 that were drawn, 387 had more trades than one answer tells, 351 traded mostly what isn't listed here, 81 had finished too few, 13 none at all, and
 * for 3 the orders of a follower would have been too small. Each is counted at the first of these.
 */
export const DRAWN_FROM = 885;
export const DRAWN: readonly string[] = [
  '0x5fc0fda4df0a9bfb5ec378debeaf7cd5a69b4137',
  '0xb480e59f46af524aac521d36693140e0c781ddbc',
  '0x7ce2058fb4ba166fa5d6e3f0e54c1c627226d6e8',
  '0xf28a9c278685e0b6da09b1bf844bbfaafc0f79af',
  '0x932f494c21e85a5f0e099d39dd0fd6a85dc7b104',
  '0xcbedf37d44d37a9e43651be85407c948efe0525b',
  '0x0ed915205c348be185a262d723dcbb56837d9dc3',
  '0xb31e19b0a3f8e2c7234e12d9c014c2734558258a',
  '0xf85255db5ccfdcb89481897cc3bbe41813a15dd3',
  '0xf36307a34896f8ed015cf688fa8586d217a5486d',
  '0x21f2258cda1cd41ddcfc04c19721597f3b0379b7',
  '0x39cea7707b8b61f48e48ea0db51e99a5ac8668ee',
  '0x8e54b2657ce200f47cd1fb4066c0555eb2414262',
  '0x2ed731019fac135d47e3263f17cba7ac28a7ebdd',
  '0xd0d49b692e10ae88b9a884251d3281a0cc000812',
  '0x465c017a4ab270cb39e72993f3972e9750d03864',
  '0xd9d870eea60fe5ee868b4f7c8227b422c8520f2f',
  '0x6b2abcc47f1792d4b603c9cb8eded2b0c018324c',
  '0x5bc81274740a73d33ec8539182c326b8b58004c2',
  '0x292262d16d7c9daafb4b0113a1f1fd44db5232de',
  '0x0395ac5e814d57ce618f32777c5a5db498b48f56',
  '0xc606f65091f09a0b05c34bb4a7d0911862e7319c',
  '0x9effeb8905fd36954d035870c682b17df14287f6',
  '0x180aaeaa1f90818c211aac06399f0eee16e8c395',
  '0xcf0ff65f957dc501c51534bc6586d5cae5f5db29',
  '0xcaeb9993020f513615c28eb3145458352012d221',
  '0xdab7903e85d53c63f45236e1fa21b8dfa87a21cd',
  '0xe17062bfb97b44d9357dd4131729bd821d62e636',
  '0x899b2d61a5943dd2452cbc9ff5d158c63a2275dd',
  '0x45a10c301849517989e55f3273185cf7c912657d',
  '0x74dd1b672c1efbdd2559aa39e31cb56792a151bd',
  '0x5fed9c9a4d6e693e2cd43d36d33240f603e8aedf',
  '0x2c00c005a9f67fe9a9a6182daa8c601d3dbb9ce2',
  '0xa9f12ca1b27941c05e3998279c06b81b8e33ca81',
  '0xe27e482cddad60c324ed176c402e132effb403df',
  '0x51d551bfffe7cb20d9ad7cf0df119a674573e113',
  '0x56063c205244aec9e420367d831cea8a310851f4',
  '0xa0741ae494310368cb7150f7178fcc9463239d30',
  '0x615d524799507db155b91fd3e5c9a8116fb60434',
  '0x118624cb30b87b207fc287495baf376865474c98',
  '0x0306ba04d5cb7942153b9855c22acd0a8c302326',
  '0xd41b774ffc54abbcc1a37689848b603c208f8ea9',
  '0x76bd5e12044c729ba0acf72d72dc79f533a5766c',
  '0x037a4d2e21e301d92d62c05bfe9a169d925914e1',
  '0x4e0a0537a8891fd35101bbbab7415ff52a219c57',
  '0x71ab12e3f4e53751658972841e6994d2fe4434db',
  '0x6b9d08a13ea662daacd96e13569f489e7e45b7a3',
  '0xb23de4f03da4d5a261fd026307584645bc5d7c52',
  '0x0dabc2b84be60b11684ce17e910ff4d1f1004040',
  '0x3e747d84f31d7669f90fa286d6f993e0e0719502',
];
