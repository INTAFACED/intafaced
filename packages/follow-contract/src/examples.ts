import type { Look } from './schemas.js';

/**
 * Three looks as the service answers them, for the screen and its pictures. The traders are made up, and so are their addresses and prices.
 * - `holder`: the trader gained, and whoever followed gained much less.
 * - `scalper`: the trader gained, and whoever followed lost.
 * - `machine`: nobody can say.
 * Written by `services/svc-follow/scripts/write-examples.ts`, and held to the service by its test.
 */
export const EXAMPLES: Readonly<Record<'holder' | 'scalper' | 'machine', Look>> = {
  holder: {
    id: '00000000-0000-4000-8000-000000000001',
    address: '0x1111111111111111111111111111111111111111',
    terms: {
      money: '1000',
      days: 90,
      delaySeconds: 10,
      share: '1',
      atStart: 'leave',
      mostLeverage: '3',
      mostPerMarket: '1',
      mostLoss: '0.5',
    },
    state: 'ready',
    progress: null,
    why: null,
    answer: {
      from: '2026-10-01T08:00:00.000Z',
      until: '2026-12-30T08:00:00.000Z',
      verdict: 'more',
      cannot: null,
      says: [
        'Following them with $1,000 for 90 days would have left you $1,046.67 after costs, and between $1,043.01 and $1,048.35 depending on what the price did in the 10 seconds before your order.',
        'They themselves made 31.4%, which is $314.26 on your money.',
        'What took the most on the way to you: what they made with money and markets you can’t follow, $211.62.',
        'Begun on 12 different days of that time, 12 would have left you with more than you had.',
        'On the way you would have been down 11.6% from the highest point.',
      ],
      money: '1000',
      left: '1046.676669532728827268',
      between: {
        least: '1043.019688688803426337',
        most: '1048.357956995240215207',
      },
      trader: {
        made: '0.314265708034062289',
        onYourMoney: '314.265708034062289',
      },
      steps: [
        {
          step: 'not_followed',
          amount: '-211.629461647510428878',
        },
        {
          step: 'start',
          amount: '4.54379363281223732',
        },
        {
          step: 'small',
          amount: '-0.136442485027762673',
        },
        {
          step: 'limits',
          amount: '0',
        },
        {
          step: 'later',
          amount: '-1.800065938601961129',
        },
        {
          step: 'gap',
          amount: '-3.737131600343105857',
        },
        {
          step: 'exchange_fee',
          amount: '-30.235900015731515124',
        },
        {
          step: 'app_fee',
          amount: '-24.593830446930925391',
        },
      ],
      began: '1314.265708034062289',
      paid: {
        exchangeFees: '41.604622',
        appFees: '23.113655',
        funding: '0.217151685879830851',
      },
      orders: {
        sent: 106,
        dollars: '92454.832027339631927121',
        closed: 53,
        closedWithGain: 25,
        tooSmall: 0,
        limited: 0,
      },
      worstFall: '0.116952838284782659',
      stoppedAt: null,
      delays: [
        {
          seconds: 0,
          left: '1048.357956995240215207',
          least: '1048.357956995240215207',
        },
        {
          seconds: 5,
          left: '1047.541163155501217714',
          least: '1045.003655390780273672',
        },
        {
          seconds: 30,
          left: '1044.813160937544735368',
          least: '1037.961275409391318609',
        },
        {
          seconds: 300,
          left: '1034.555334414370307733',
          least: '1007.910278651398525409',
        },
      ],
      starts: [
        {
          from: '2026-10-01T08:00:00.000Z',
          left: '1046.676669532728827268',
        },
        {
          from: '2026-10-08T06:00:00.000Z',
          left: '1105.627071540145641685',
        },
        {
          from: '2026-10-15T04:00:00.000Z',
          left: '1076.408402059949463414',
        },
        {
          from: '2026-10-22T02:00:00.000Z',
          left: '1108.007117591158638912',
        },
        {
          from: '2026-10-29T00:00:00.000Z',
          left: '1065.721856212163332602',
        },
        {
          from: '2026-11-04T22:00:00.000Z',
          left: '1076.669638641299792743',
        },
        {
          from: '2026-11-11T20:00:00.000Z',
          left: '1034.654912567596093108',
        },
        {
          from: '2026-11-18T18:00:00.000Z',
          left: '1014.60921169445083498',
        },
        {
          from: '2026-11-25T16:00:00.000Z',
          left: '1019.136971389918305081',
        },
        {
          from: '2026-12-02T14:00:00.000Z',
          left: '1015.647391135203731309',
        },
        {
          from: '2026-12-09T12:00:00.000Z',
          left: '1042.28525660144900358',
        },
        {
          from: '2026-12-16T10:00:00.000Z',
          left: '1070.914156113905655501',
        },
      ],
      enough: '20',
      worth: [
        {
          at: '2026-10-02T00:00:00.000Z',
          dollars: '1000',
        },
        {
          at: '2026-10-03T00:00:00.000Z',
          dollars: '1000',
        },
        {
          at: '2026-10-04T00:00:00.000Z',
          dollars: '1002.776270087752340612',
        },
        {
          at: '2026-10-05T00:00:00.000Z',
          dollars: '995.289964921903066679',
        },
        {
          at: '2026-10-06T00:00:00.000Z',
          dollars: '988.894095379949590999',
        },
        {
          at: '2026-10-07T00:00:00.000Z',
          dollars: '978.085647274848158373',
        },
        {
          at: '2026-10-08T00:00:00.000Z',
          dollars: '959.416118490326115609',
        },
        {
          at: '2026-10-09T00:00:00.000Z',
          dollars: '954.200523775702255331',
        },
        {
          at: '2026-10-10T00:00:00.000Z',
          dollars: '945.797643347255498017',
        },
        {
          at: '2026-10-11T00:00:00.000Z',
          dollars: '934.074034906196420288',
        },
        {
          at: '2026-10-12T00:00:00.000Z',
          dollars: '934.166493628172000409',
        },
        {
          at: '2026-10-13T00:00:00.000Z',
          dollars: '939.981934945098870141',
        },
        {
          at: '2026-10-14T00:00:00.000Z',
          dollars: '948.57148250407768183',
        },
        {
          at: '2026-10-15T00:00:00.000Z',
          dollars: '966.143417637001159085',
        },
        {
          at: '2026-10-16T00:00:00.000Z',
          dollars: '972.422380453262500164',
        },
        {
          at: '2026-10-17T00:00:00.000Z',
          dollars: '984.967144400422610548',
        },
        {
          at: '2026-10-18T00:00:00.000Z',
          dollars: '983.707503892476580071',
        },
        {
          at: '2026-10-19T00:00:00.000Z',
          dollars: '994.29361671106195605',
        },
        {
          at: '2026-10-20T00:00:00.000Z',
          dollars: '978.800223355680063727',
        },
        {
          at: '2026-10-21T00:00:00.000Z',
          dollars: '952.253767436192942776',
        },
        {
          at: '2026-10-22T00:00:00.000Z',
          dollars: '944.641799337555651926',
        },
        {
          at: '2026-10-23T00:00:00.000Z',
          dollars: '937.908692535493208631',
        },
        {
          at: '2026-10-24T00:00:00.000Z',
          dollars: '948.845413892351244199',
        },
        {
          at: '2026-10-25T00:00:00.000Z',
          dollars: '950.146141339418692489',
        },
        {
          at: '2026-10-26T00:00:00.000Z',
          dollars: '944.84059212992344886',
        },
        {
          at: '2026-10-27T00:00:00.000Z',
          dollars: '955.033796903363278433',
        },
        {
          at: '2026-10-28T00:00:00.000Z',
          dollars: '947.203079353451624747',
        },
        {
          at: '2026-10-29T00:00:00.000Z',
          dollars: '975.617686095514372474',
        },
        {
          at: '2026-10-30T00:00:00.000Z',
          dollars: '979.875510597365478697',
        },
        {
          at: '2026-10-31T00:00:00.000Z',
          dollars: '984.856255899406282062',
        },
        {
          at: '2026-11-01T00:00:00.000Z',
          dollars: '1005.668552560978835745',
        },
        {
          at: '2026-11-02T00:00:00.000Z',
          dollars: '993.928270602494985593',
        },
        {
          at: '2026-11-03T00:00:00.000Z',
          dollars: '987.298000276756110118',
        },
        {
          at: '2026-11-04T00:00:00.000Z',
          dollars: '973.446669885723443545',
        },
        {
          at: '2026-11-05T00:00:00.000Z',
          dollars: '955.574159971976822942',
        },
        {
          at: '2026-11-06T00:00:00.000Z',
          dollars: '979.050106002938769158',
        },
        {
          at: '2026-11-07T00:00:00.000Z',
          dollars: '974.656578756431947509',
        },
        {
          at: '2026-11-08T00:00:00.000Z',
          dollars: '984.636713091217458107',
        },
        {
          at: '2026-11-09T00:00:00.000Z',
          dollars: '990.10815892662107233',
        },
        {
          at: '2026-11-10T00:00:00.000Z',
          dollars: '989.080179705946835391',
        },
        {
          at: '2026-11-11T00:00:00.000Z',
          dollars: '983.938867413860360827',
        },
        {
          at: '2026-11-12T00:00:00.000Z',
          dollars: '1002.922828988670101574',
        },
        {
          at: '2026-11-13T00:00:00.000Z',
          dollars: '1012.967477928986258793',
        },
        {
          at: '2026-11-14T00:00:00.000Z',
          dollars: '1036.22132313108052899',
        },
        {
          at: '2026-11-15T00:00:00.000Z',
          dollars: '1036.066952088740171586',
        },
        {
          at: '2026-11-16T00:00:00.000Z',
          dollars: '1053.719097969419861935',
        },
        {
          at: '2026-11-17T00:00:00.000Z',
          dollars: '1060.604822079503055148',
        },
        {
          at: '2026-11-18T00:00:00.000Z',
          dollars: '1023.333096873647093875',
        },
        {
          at: '2026-11-19T00:00:00.000Z',
          dollars: '1028.821868953314265883',
        },
        {
          at: '2026-11-20T00:00:00.000Z',
          dollars: '1026.799639364444775461',
        },
        {
          at: '2026-11-21T00:00:00.000Z',
          dollars: '1042.129100284265425997',
        },
        {
          at: '2026-11-22T00:00:00.000Z',
          dollars: '1028.341473739127470934',
        },
        {
          at: '2026-11-23T00:00:00.000Z',
          dollars: '1020.621063122470225809',
        },
        {
          at: '2026-11-24T00:00:00.000Z',
          dollars: '1012.346356538722613795',
        },
        {
          at: '2026-11-25T00:00:00.000Z',
          dollars: '999.517087539178536107',
        },
        {
          at: '2026-11-26T00:00:00.000Z',
          dollars: '1032.355410298430408744',
        },
        {
          at: '2026-11-27T00:00:00.000Z',
          dollars: '1039.712834393279163789',
        },
        {
          at: '2026-11-28T00:00:00.000Z',
          dollars: '1036.82487863754671012',
        },
        {
          at: '2026-11-29T00:00:00.000Z',
          dollars: '1047.13945303458305788',
        },
        {
          at: '2026-11-30T00:00:00.000Z',
          dollars: '1041.858077511618669739',
        },
        {
          at: '2026-12-01T00:00:00.000Z',
          dollars: '1041.739851813308699012',
        },
        {
          at: '2026-12-02T00:00:00.000Z',
          dollars: '1028.86789047246144768',
        },
        {
          at: '2026-12-03T00:00:00.000Z',
          dollars: '1030.542333391798255882',
        },
        {
          at: '2026-12-04T00:00:00.000Z',
          dollars: '1039.633799997081697334',
        },
        {
          at: '2026-12-05T00:00:00.000Z',
          dollars: '1040.888483537344489505',
        },
        {
          at: '2026-12-06T00:00:00.000Z',
          dollars: '1037.876493176827658607',
        },
        {
          at: '2026-12-07T00:00:00.000Z',
          dollars: '1037.2084673436455658',
        },
        {
          at: '2026-12-08T00:00:00.000Z',
          dollars: '1038.369800615089170773',
        },
        {
          at: '2026-12-09T00:00:00.000Z',
          dollars: '1027.210286211337878076',
        },
        {
          at: '2026-12-10T00:00:00.000Z',
          dollars: '1011.893661539413422484',
        },
        {
          at: '2026-12-11T00:00:00.000Z',
          dollars: '1009.111804030997731961',
        },
        {
          at: '2026-12-12T00:00:00.000Z',
          dollars: '1008.131360925463044533',
        },
        {
          at: '2026-12-13T00:00:00.000Z',
          dollars: '1014.664627890820377839',
        },
        {
          at: '2026-12-14T00:00:00.000Z',
          dollars: '1002.580855362717161627',
        },
        {
          at: '2026-12-15T00:00:00.000Z',
          dollars: '989.420256134372082492',
        },
        {
          at: '2026-12-16T00:00:00.000Z',
          dollars: '995.747760632601777323',
        },
        {
          at: '2026-12-17T00:00:00.000Z',
          dollars: '977.894038275973659263',
        },
        {
          at: '2026-12-18T00:00:00.000Z',
          dollars: '957.068286325561303786',
        },
        {
          at: '2026-12-19T00:00:00.000Z',
          dollars: '959.602687719587741741',
        },
        {
          at: '2026-12-20T00:00:00.000Z',
          dollars: '949.566662850477726877',
        },
        {
          at: '2026-12-21T00:00:00.000Z',
          dollars: '958.118276992416937839',
        },
        {
          at: '2026-12-22T00:00:00.000Z',
          dollars: '960.847214713410040395',
        },
        {
          at: '2026-12-23T00:00:00.000Z',
          dollars: '956.107787603227475063',
        },
        {
          at: '2026-12-24T00:00:00.000Z',
          dollars: '969.699892303303829692',
        },
        {
          at: '2026-12-25T00:00:00.000Z',
          dollars: '982.784600855882336079',
        },
        {
          at: '2026-12-26T00:00:00.000Z',
          dollars: '991.982174996664369349',
        },
        {
          at: '2026-12-27T00:00:00.000Z',
          dollars: '1013.691903424797873153',
        },
        {
          at: '2026-12-28T00:00:00.000Z',
          dollars: '1023.835854248118545342',
        },
        {
          at: '2026-12-29T00:00:00.000Z',
          dollars: '1052.465575127259043935',
        },
        {
          at: '2026-12-30T00:00:00.000Z',
          dollars: '1050.355482531992624906',
        },
        {
          at: '2026-12-30T08:00:00.000Z',
          dollars: '1046.676669532728827268',
        },
      ],
      assumed: [
        {
          what: 'delay',
          value: '10',
          words: 'Each of your orders is filled 10 seconds after theirs.',
        },
        {
          what: 'price_after_delay',
          value: 'between two known prices',
          words:
            'The price after the delay lies on the line between their price and the next one that is known: a minute later in the last days, up to an hour later for older trades. The worse end moves every price against you by as much as the market usually moved in that time.',
        },
        {
          what: 'gap',
          value: '0.001% to 0.007%',
          words: 'You buy and sell at once, so each order costs half the gap between buyers and sellers. It is as wide as just now.',
        },
        {
          what: 'exchange_fee',
          value: '0.045%',
          words: 'You pay the exchange’s fee of somebody who trades at once and has traded little before.',
        },
        {
          what: 'app_fee',
          value: '0.025%',
          words: 'Our fee comes on top of it.',
        },
        {
          what: 'smallest_order',
          value: '10',
          words:
            'The exchange takes no order below $10, unless it closes the whole position. What is too small waits until it is large enough.',
        },
        {
          what: 'share',
          value: '1',
          words: 'Each new position gets the same part of your money as of theirs, by all the money they had there at that time.',
        },
        {
          what: 'limits',
          value: '1 / 3 / 0.5',
          words: 'At most 1 times your money in one market and 3 times in all, and it ends when 50% of your money is lost.',
        },
        {
          what: 'at_start',
          value: 'leave',
          words: 'What they held before you came is left alone until they are out of it.',
        },
        {
          what: 'closed_at_end',
          value: 'yes',
          words: 'What is still open at the end is closed at the last price, with its costs.',
        },
        {
          what: 'loss_looked_at_hourly',
          value: '3600',
          words: 'Your loss is looked at once an hour, so a fast fall can go past the limit.',
        },
      ],
      unknown: [
        {
          what: 'future',
          count: null,
          words: 'All of this has already happened. It doesn’t say what comes next.',
        },
        {
          what: 'other_accounts',
          count: null,
          words: 'Whether they trade with other accounts or on other exchanges. A trade here can be the other half of one there.',
        },
        {
          what: 'reasons',
          count: null,
          words: 'Why they trade. They haven’t agreed to anything and don’t know that somebody follows.',
        },
        {
          what: 'depth',
          count: null,
          words: 'How much was on offer. A large order, or many people who follow the same trader at once, gets a worse price than this.',
        },
        {
          what: 'markets_left_out',
          count: 2,
          words:
            '2 trades on 1 market are left out, because nobody can follow them here or because they hardly count: 1.8% of all they traded.',
        },
        {
          what: 'coarse_prices',
          count: 86,
          words: 'For 86 of 105 orders only the prices of each quarter of an hour or hour are left.',
        },
        {
          what: 'funding',
          count: 9,
          words: 'What holding cost isn’t known for 9 hours, and counts as nothing.',
        },
      ],
    },
    askedAt: '2026-12-30T08:11:00.000Z',
    readAt: '2026-12-30T08:11:00.000Z',
  },
  scalper: {
    id: '00000000-0000-4000-8000-000000000002',
    address: '0x2222222222222222222222222222222222222222',
    terms: {
      money: '1000',
      days: 90,
      delaySeconds: 10,
      share: '1',
      atStart: 'leave',
      mostLeverage: '3',
      mostPerMarket: '1',
      mostLoss: '0.5',
    },
    state: 'ready',
    progress: null,
    why: null,
    answer: {
      from: '2026-10-01T08:00:00.000Z',
      until: '2026-12-30T08:00:00.000Z',
      verdict: 'less',
      cannot: null,
      says: [
        'Following them with $1,000 for 90 days would have left you $824.85 after costs, and between $818.66 and $827.93 depending on what the price did in the 10 seconds before your order.',
        'They themselves made 16%, which is $160.65 on your money.',
        'What took the most on the way to you: the exchange’s fee, $149.77.',
        'Begun on 12 different days of that time, none would have left you with more than you had.',
        'On the way you would have been down 17.5% from the highest point.',
      ],
      money: '1000',
      left: '824.856848510271173536',
      between: {
        least: '818.662827742273398238',
        most: '827.934444613305883525',
      },
      trader: {
        made: '0.160651120630822627',
        onYourMoney: '160.651120630822627',
      },
      steps: [
        {
          step: 'not_followed',
          amount: '-0.32303451707335598',
        },
        {
          step: 'start',
          amount: '-1.569039219716284523',
        },
        {
          step: 'small',
          amount: '-0.096405025003478965',
        },
        {
          step: 'limits',
          amount: '0',
        },
        {
          step: 'later',
          amount: '-4.299809331200508908',
        },
        {
          step: 'gap',
          amount: '-70.845366288695136905',
        },
        {
          step: 'exchange_fee',
          amount: '-149.778752253633864404',
        },
        {
          step: 'app_fee',
          amount: '-108.881865485228823779',
        },
      ],
      began: '1160.651120630822627',
      paid: {
        exchangeFees: '201.163088',
        appFees: '111.757134',
        funding: '0.184255469925269661',
      },
      orders: {
        sent: 662,
        dollars: '447029.809855614608673005',
        closed: 331,
        closedWithGain: 101,
        tooSmall: 0,
        limited: 0,
      },
      worstFall: '0.175143151489728827',
      stoppedAt: null,
      delays: [
        {
          seconds: 0,
          left: '827.934444613305883525',
          least: '827.934444613305883525',
        },
        {
          seconds: 5,
          left: '825.966582014182652632',
          least: '821.724714032237959619',
        },
        {
          seconds: 30,
          left: '819.860935198138597401',
          least: '808.494856961885572791',
        },
        {
          seconds: 300,
          left: '788.135235698285055666',
          least: '746.941738976595411338',
        },
      ],
      starts: [
        {
          from: '2026-10-01T08:00:00.000Z',
          left: '824.856848510271173536',
        },
        {
          from: '2026-10-08T06:00:00.000Z',
          left: '850.846173694755253224',
        },
        {
          from: '2026-10-15T04:00:00.000Z',
          left: '854.531944952825030387',
        },
        {
          from: '2026-10-22T02:00:00.000Z',
          left: '870.929700593183793868',
        },
        {
          from: '2026-10-29T00:00:00.000Z',
          left: '883.583720793576140732',
        },
        {
          from: '2026-11-04T22:00:00.000Z',
          left: '897.541497852338980209',
        },
        {
          from: '2026-11-11T20:00:00.000Z',
          left: '916.823857033362669378',
        },
        {
          from: '2026-11-18T18:00:00.000Z',
          left: '920.43106880496981458',
        },
        {
          from: '2026-11-25T16:00:00.000Z',
          left: '944.645484450514695202',
        },
        {
          from: '2026-12-02T14:00:00.000Z',
          left: '959.024833537863578692',
        },
        {
          from: '2026-12-09T12:00:00.000Z',
          left: '971.34121178641146634',
        },
        {
          from: '2026-12-16T10:00:00.000Z',
          left: '991.164136157468659334',
        },
      ],
      enough: '20',
      worth: [
        {
          at: '2026-10-02T00:00:00.000Z',
          dollars: '998.688573617648554114',
        },
        {
          at: '2026-10-03T00:00:00.000Z',
          dollars: '991.815538938882703848',
        },
        {
          at: '2026-10-04T00:00:00.000Z',
          dollars: '984.85325131220331166',
        },
        {
          at: '2026-10-05T00:00:00.000Z',
          dollars: '982.798105388538732026',
        },
        {
          at: '2026-10-06T00:00:00.000Z',
          dollars: '976.966648350010898266',
        },
        {
          at: '2026-10-07T00:00:00.000Z',
          dollars: '975.183260080827115247',
        },
        {
          at: '2026-10-08T00:00:00.000Z',
          dollars: '970.552243975627148723',
        },
        {
          at: '2026-10-09T00:00:00.000Z',
          dollars: '967.392563916193855945',
        },
        {
          at: '2026-10-10T00:00:00.000Z',
          dollars: '966.671738212533256286',
        },
        {
          at: '2026-10-11T00:00:00.000Z',
          dollars: '967.523364877111132162',
        },
        {
          at: '2026-10-12T00:00:00.000Z',
          dollars: '965.66474658036534376',
        },
        {
          at: '2026-10-13T00:00:00.000Z',
          dollars: '964.326188517132646666',
        },
        {
          at: '2026-10-14T00:00:00.000Z',
          dollars: '962.120617188998092949',
        },
        {
          at: '2026-10-15T00:00:00.000Z',
          dollars: '965.259526367556956404',
        },
        {
          at: '2026-10-16T00:00:00.000Z',
          dollars: '964.77266332607232674',
        },
        {
          at: '2026-10-17T00:00:00.000Z',
          dollars: '963.847175482271800293',
        },
        {
          at: '2026-10-18T00:00:00.000Z',
          dollars: '959.451802117813527611',
        },
        {
          at: '2026-10-19T00:00:00.000Z',
          dollars: '958.568398905397368779',
        },
        {
          at: '2026-10-20T00:00:00.000Z',
          dollars: '955.581153797574888345',
        },
        {
          at: '2026-10-21T00:00:00.000Z',
          dollars: '947.772055907421734279',
        },
        {
          at: '2026-10-22T00:00:00.000Z',
          dollars: '948.678093710027013287',
        },
        {
          at: '2026-10-23T00:00:00.000Z',
          dollars: '944.641588695276229071',
        },
        {
          at: '2026-10-24T00:00:00.000Z',
          dollars: '942.745884658359032425',
        },
        {
          at: '2026-10-25T00:00:00.000Z',
          dollars: '941.089377698701047117',
        },
        {
          at: '2026-10-26T00:00:00.000Z',
          dollars: '937.872909169120687918',
        },
        {
          at: '2026-10-27T00:00:00.000Z',
          dollars: '934.059894620350533952',
        },
        {
          at: '2026-10-28T00:00:00.000Z',
          dollars: '935.314695028647963533',
        },
        {
          at: '2026-10-29T00:00:00.000Z',
          dollars: '933.525171862713870944',
        },
        {
          at: '2026-10-30T00:00:00.000Z',
          dollars: '924.650856848382507072',
        },
        {
          at: '2026-10-31T00:00:00.000Z',
          dollars: '921.233509690298748455',
        },
        {
          at: '2026-11-01T00:00:00.000Z',
          dollars: '922.382021207333892154',
        },
        {
          at: '2026-11-02T00:00:00.000Z',
          dollars: '922.896823027554078439',
        },
        {
          at: '2026-11-03T00:00:00.000Z',
          dollars: '919.759264977143235872',
        },
        {
          at: '2026-11-04T00:00:00.000Z',
          dollars: '919.12228898960437117',
        },
        {
          at: '2026-11-05T00:00:00.000Z',
          dollars: '918.986168907730539361',
        },
        {
          at: '2026-11-06T00:00:00.000Z',
          dollars: '916.924236161430191712',
        },
        {
          at: '2026-11-07T00:00:00.000Z',
          dollars: '914.396212093800290828',
        },
        {
          at: '2026-11-08T00:00:00.000Z',
          dollars: '914.772852618810319599',
        },
        {
          at: '2026-11-09T00:00:00.000Z',
          dollars: '912.13168837271839303',
        },
        {
          at: '2026-11-10T00:00:00.000Z',
          dollars: '907.510579673843154872',
        },
        {
          at: '2026-11-11T00:00:00.000Z',
          dollars: '903.534475728840787791',
        },
        {
          at: '2026-11-12T00:00:00.000Z',
          dollars: '899.282878593572585783',
        },
        {
          at: '2026-11-13T00:00:00.000Z',
          dollars: '900.71418198349903812',
        },
        {
          at: '2026-11-14T00:00:00.000Z',
          dollars: '903.090215584724909436',
        },
        {
          at: '2026-11-15T00:00:00.000Z',
          dollars: '902.789289438698160861',
        },
        {
          at: '2026-11-16T00:00:00.000Z',
          dollars: '902.971702338865178096',
        },
        {
          at: '2026-11-17T00:00:00.000Z',
          dollars: '899.489581570416146768',
        },
        {
          at: '2026-11-18T00:00:00.000Z',
          dollars: '898.561309174247148846',
        },
        {
          at: '2026-11-19T00:00:00.000Z',
          dollars: '895.129270443885772115',
        },
        {
          at: '2026-11-20T00:00:00.000Z',
          dollars: '891.483148585949259937',
        },
        {
          at: '2026-11-21T00:00:00.000Z',
          dollars: '888.616791377270274347',
        },
        {
          at: '2026-11-22T00:00:00.000Z',
          dollars: '885.048253692204920898',
        },
        {
          at: '2026-11-23T00:00:00.000Z',
          dollars: '883.979298697528417409',
        },
        {
          at: '2026-11-24T00:00:00.000Z',
          dollars: '880.354597689916219176',
        },
        {
          at: '2026-11-25T00:00:00.000Z',
          dollars: '875.546440413031668208',
        },
        {
          at: '2026-11-26T00:00:00.000Z',
          dollars: '872.540000944084040383',
        },
        {
          at: '2026-11-27T00:00:00.000Z',
          dollars: '870.804342088852415818',
        },
        {
          at: '2026-11-28T00:00:00.000Z',
          dollars: '870.152193134421543474',
        },
        {
          at: '2026-11-29T00:00:00.000Z',
          dollars: '867.57772683279600225',
        },
        {
          at: '2026-11-30T00:00:00.000Z',
          dollars: '866.660970958607427268',
        },
        {
          at: '2026-12-01T00:00:00.000Z',
          dollars: '864.957877831222409426',
        },
        {
          at: '2026-12-02T00:00:00.000Z',
          dollars: '862.579551024708644192',
        },
        {
          at: '2026-12-03T00:00:00.000Z',
          dollars: '859.880236101554242066',
        },
        {
          at: '2026-12-04T00:00:00.000Z',
          dollars: '856.993606402659710912',
        },
        {
          at: '2026-12-05T00:00:00.000Z',
          dollars: '853.24640091408995759',
        },
        {
          at: '2026-12-06T00:00:00.000Z',
          dollars: '854.372379515116404021',
        },
        {
          at: '2026-12-07T00:00:00.000Z',
          dollars: '852.736425563543956485',
        },
        {
          at: '2026-12-08T00:00:00.000Z',
          dollars: '849.239213047986052562',
        },
        {
          at: '2026-12-09T00:00:00.000Z',
          dollars: '848.553342543765640256',
        },
        {
          at: '2026-12-10T00:00:00.000Z',
          dollars: '848.141737744483915054',
        },
        {
          at: '2026-12-11T00:00:00.000Z',
          dollars: '849.092011021754141642',
        },
        {
          at: '2026-12-12T00:00:00.000Z',
          dollars: '846.775252250963751008',
        },
        {
          at: '2026-12-13T00:00:00.000Z',
          dollars: '844.34475610232814599',
        },
        {
          at: '2026-12-14T00:00:00.000Z',
          dollars: '840.026212239890057086',
        },
        {
          at: '2026-12-15T00:00:00.000Z',
          dollars: '837.181164367940821119',
        },
        {
          at: '2026-12-16T00:00:00.000Z',
          dollars: '832.613092890315859931',
        },
        {
          at: '2026-12-17T00:00:00.000Z',
          dollars: '832.377480146701703298',
        },
        {
          at: '2026-12-18T00:00:00.000Z',
          dollars: '833.317613322018996405',
        },
        {
          at: '2026-12-19T00:00:00.000Z',
          dollars: '832.092441941928546058',
        },
        {
          at: '2026-12-20T00:00:00.000Z',
          dollars: '830.637419332960243883',
        },
        {
          at: '2026-12-21T00:00:00.000Z',
          dollars: '830.801198710084614122',
        },
        {
          at: '2026-12-22T00:00:00.000Z',
          dollars: '832.069348605101898114',
        },
        {
          at: '2026-12-23T00:00:00.000Z',
          dollars: '829.987552850692661188',
        },
        {
          at: '2026-12-24T00:00:00.000Z',
          dollars: '829.855332451050903632',
        },
        {
          at: '2026-12-25T00:00:00.000Z',
          dollars: '830.046356265021198744',
        },
        {
          at: '2026-12-26T00:00:00.000Z',
          dollars: '831.538622537402754084',
        },
        {
          at: '2026-12-27T00:00:00.000Z',
          dollars: '831.301888206837564762',
        },
        {
          at: '2026-12-28T00:00:00.000Z',
          dollars: '828.968527286900522896',
        },
        {
          at: '2026-12-29T00:00:00.000Z',
          dollars: '826.708210871006688093',
        },
        {
          at: '2026-12-30T00:00:00.000Z',
          dollars: '825.340759453802325637',
        },
        {
          at: '2026-12-30T08:00:00.000Z',
          dollars: '824.856848510271173536',
        },
      ],
      assumed: [
        {
          what: 'delay',
          value: '10',
          words: 'Each of your orders is filled 10 seconds after theirs.',
        },
        {
          what: 'price_after_delay',
          value: 'between two known prices',
          words:
            'The price after the delay lies on the line between their price and the next one that is known: a minute later in the last days, up to an hour later for older trades. The worse end moves every price against you by as much as the market usually moved in that time.',
        },
        {
          what: 'gap',
          value: '0.009% to 0.016%',
          words: 'You buy and sell at once, so each order costs half the gap between buyers and sellers. It is as wide as just now.',
        },
        {
          what: 'exchange_fee',
          value: '0.045%',
          words: 'You pay the exchange’s fee of somebody who trades at once and has traded little before.',
        },
        {
          what: 'app_fee',
          value: '0.025%',
          words: 'Our fee comes on top of it.',
        },
        {
          what: 'smallest_order',
          value: '10',
          words:
            'The exchange takes no order below $10, unless it closes the whole position. What is too small waits until it is large enough.',
        },
        {
          what: 'share',
          value: '1',
          words: 'Each new position gets the same part of your money as of theirs, by all the money they had there at that time.',
        },
        {
          what: 'limits',
          value: '1 / 3 / 0.5',
          words: 'At most 1 times your money in one market and 3 times in all, and it ends when 50% of your money is lost.',
        },
        {
          what: 'at_start',
          value: 'leave',
          words: 'What they held before you came is left alone until they are out of it.',
        },
        {
          what: 'closed_at_end',
          value: 'yes',
          words: 'What is still open at the end is closed at the last price, with its costs.',
        },
        {
          what: 'loss_looked_at_hourly',
          value: '3600',
          words: 'Your loss is looked at once an hour, so a fast fall can go past the limit.',
        },
      ],
      unknown: [
        {
          what: 'future',
          count: null,
          words: 'All of this has already happened. It doesn’t say what comes next.',
        },
        {
          what: 'other_accounts',
          count: null,
          words: 'Whether they trade with other accounts or on other exchanges. A trade here can be the other half of one there.',
        },
        {
          what: 'reasons',
          count: null,
          words: 'Why they trade. They haven’t agreed to anything and don’t know that somebody follows.',
        },
        {
          what: 'depth',
          count: null,
          words: 'How much was on offer. A large order, or many people who follow the same trader at once, gets a worse price than this.',
        },
        {
          what: 'coarse_prices',
          count: 539,
          words: 'For 539 of 662 orders only the prices of each quarter of an hour or hour are left.',
        },
      ],
    },
    askedAt: '2026-12-30T08:11:00.000Z',
    readAt: '2026-12-30T08:11:00.000Z',
  },
  machine: {
    id: '00000000-0000-4000-8000-000000000003',
    address: '0x3333333333333333333333333333333333333333',
    terms: {
      money: '1000',
      days: 90,
      delaySeconds: 10,
      share: '1',
      atStart: 'leave',
      mostLeverage: '3',
      mostPerMarket: '1',
      mostLoss: '0.5',
    },
    state: 'ready',
    progress: null,
    why: null,
    answer: {
      from: '2026-12-25T08:00:00.000Z',
      until: '2026-12-30T08:00:00.000Z',
      verdict: 'cannot',
      cannot: 'too_little_known',
      says: [
        'Nobody can say what following them would have left you.',
        'They trade so often that the exchange no longer tells of enough of it. Less than two weeks is left, and that says nothing.',
      ],
      money: '1000',
      left: null,
      between: null,
      trader: {
        made: null,
        onYourMoney: null,
      },
      steps: [],
      began: null,
      paid: null,
      orders: null,
      worstFall: null,
      stoppedAt: null,
      delays: [],
      starts: [],
      enough: null,
      worth: [],
      assumed: [],
      unknown: [
        {
          what: 'future',
          count: null,
          words: 'All of this has already happened. It doesn’t say what comes next.',
        },
        {
          what: 'other_accounts',
          count: null,
          words: 'Whether they trade with other accounts or on other exchanges. A trade here can be the other half of one there.',
        },
        {
          what: 'reasons',
          count: null,
          words: 'Why they trade. They haven’t agreed to anything and don’t know that somebody follows.',
        },
        {
          what: 'depth',
          count: null,
          words: 'How much was on offer. A large order, or many people who follow the same trader at once, gets a worse price than this.',
        },
        {
          what: 'history_cut',
          count: null,
          words: 'The exchange no longer tells of trades before 2026-12-25, so it begins there.',
        },
      ],
    },
    askedAt: '2026-12-30T08:11:00.000Z',
    readAt: '2026-12-30T08:11:00.000Z',
  },
};
