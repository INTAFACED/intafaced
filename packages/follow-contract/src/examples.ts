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
        'Following them with $1,000 for 90 days would have left you $1,048.07 after costs, and between $1,044.42 and $1,049.82 depending on what the price did in the 10 seconds before your order.',
        'They themselves made 31.4%, which is $314.26 on your money.',
        'The same money in Bitcoin, bought once and left alone, would have become $920.40.',
        'What took the most on the way to you: what they made with money and markets you can’t follow, $209.79.',
        'Begun on 12 different days of that time, 12 would have left you with more than you had.',
        'On the way you would have been down 11.7% from the highest point.',
      ],
      money: '1000',
      left: '1048.077239931183252927',
      between: {
        least: '1044.429584645443514266',
        most: '1049.825379105328442674',
      },
      trader: {
        made: '0.314265708034062289',
        onYourMoney: '314.265708034062289',
      },
      inBitcoin: '920.406554503150306374',
      steps: [
        {
          step: 'not_followed',
          amount: '-209.799419985395677307',
        },
        {
          step: 'start',
          amount: '4.551334951791509982',
        },
        {
          step: 'small',
          amount: '-0.156129572592713957',
        },
        {
          step: 'limits',
          amount: '0',
        },
        {
          step: 'later',
          amount: '-1.751370451142175883',
        },
        {
          step: 'gap',
          amount: '-3.704183620296484174',
        },
        {
          step: 'exchange_fee',
          amount: '-30.572049969428806378',
        },
        {
          step: 'app_fee',
          amount: '-24.756649455814688356',
        },
      ],
      began: '1314.265708034062289',
      paid: {
        exchangeFees: '41.812726',
        appFees: '23.229269',
        funding: '0.218257143778480009',
      },
      orders: {
        sent: 106,
        dollars: '92917.28524273578872646',
        closed: 53,
        closedWithGain: 25,
        tooSmall: 0,
        limited: 0,
      },
      guessed: null,
      worstFall: '0.116770046576309258',
      worstFallAtMost: '0.116779029245996705',
      stoppedAt: null,
      delays: [
        {
          seconds: 0,
          left: '1049.825379105328442674',
          least: '1049.825379105328442674',
        },
        {
          seconds: 5,
          left: '1048.970094025473624929',
          least: '1046.439427065173843738',
        },
        {
          seconds: 30,
          left: '1046.216545338349923704',
          least: '1039.468935903946793338',
        },
        {
          seconds: 300,
          left: '1035.759422246812820083',
          least: '1009.060089074086923217',
        },
      ],
      starts: [
        {
          from: '2026-10-01T08:00:00.000Z',
          left: '1048.077239931183252927',
        },
        {
          from: '2026-10-08T06:00:00.000Z',
          left: '1107.20013588683049465',
        },
        {
          from: '2026-10-15T04:00:00.000Z',
          left: '1077.794067042854754386',
        },
        {
          from: '2026-10-22T02:00:00.000Z',
          left: '1109.575249613360715573',
        },
        {
          from: '2026-10-29T00:00:00.000Z',
          left: '1066.837764027429579046',
        },
        {
          from: '2026-11-04T22:00:00.000Z',
          left: '1077.768994775249168474',
        },
        {
          from: '2026-11-11T20:00:00.000Z',
          left: '1035.7837718373566018',
        },
        {
          from: '2026-11-18T18:00:00.000Z',
          left: '1015.74464678593781042',
        },
        {
          from: '2026-11-25T16:00:00.000Z',
          left: '1020.261049099794334157',
        },
        {
          from: '2026-12-02T14:00:00.000Z',
          left: '1016.756313435631025196',
        },
        {
          from: '2026-12-09T12:00:00.000Z',
          left: '1043.356557189781322326',
        },
        {
          from: '2026-12-16T10:00:00.000Z',
          left: '1071.533223455192526005',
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
          dollars: '988.874654584989246092',
        },
        {
          at: '2026-10-07T00:00:00.000Z',
          dollars: '978.03335405403644133',
        },
        {
          at: '2026-10-08T00:00:00.000Z',
          dollars: '959.337515688534653764',
        },
        {
          at: '2026-10-09T00:00:00.000Z',
          dollars: '954.121920973910793486',
        },
        {
          at: '2026-10-10T00:00:00.000Z',
          dollars: '945.719040545464036172',
        },
        {
          at: '2026-10-11T00:00:00.000Z',
          dollars: '933.995432104404958443',
        },
        {
          at: '2026-10-12T00:00:00.000Z',
          dollars: '934.077575867228790029',
        },
        {
          at: '2026-10-13T00:00:00.000Z',
          dollars: '939.901074601983061034',
        },
        {
          at: '2026-10-14T00:00:00.000Z',
          dollars: '948.5025228143168832',
        },
        {
          at: '2026-10-15T00:00:00.000Z',
          dollars: '966.090803976201219502',
        },
        {
          at: '2026-10-16T00:00:00.000Z',
          dollars: '972.375607677873036248',
        },
        {
          at: '2026-10-17T00:00:00.000Z',
          dollars: '984.937278368897243818',
        },
        {
          at: '2026-10-18T00:00:00.000Z',
          dollars: '983.685245793136872746',
        },
        {
          at: '2026-10-19T00:00:00.000Z',
          dollars: '994.319521090423729055',
        },
        {
          at: '2026-10-20T00:00:00.000Z',
          dollars: '978.755639559630636128',
        },
        {
          at: '2026-10-21T00:00:00.000Z',
          dollars: '952.190762153037694831',
        },
        {
          at: '2026-10-22T00:00:00.000Z',
          dollars: '944.573511635872550204',
        },
        {
          at: '2026-10-23T00:00:00.000Z',
          dollars: '937.652162047663117359',
        },
        {
          at: '2026-10-24T00:00:00.000Z',
          dollars: '948.894648704303750582',
        },
        {
          at: '2026-10-25T00:00:00.000Z',
          dollars: '950.198037858970927619',
        },
        {
          at: '2026-10-26T00:00:00.000Z',
          dollars: '944.881631454640427693',
        },
        {
          at: '2026-10-27T00:00:00.000Z',
          dollars: '955.092240527617480178',
        },
        {
          at: '2026-10-28T00:00:00.000Z',
          dollars: '947.261522977705826492',
        },
        {
          at: '2026-10-29T00:00:00.000Z',
          dollars: '975.907322833879839323',
        },
        {
          at: '2026-10-30T00:00:00.000Z',
          dollars: '980.260304450568259929',
        },
        {
          at: '2026-10-31T00:00:00.000Z',
          dollars: '985.241049752609063294',
        },
        {
          at: '2026-11-01T00:00:00.000Z',
          dollars: '1006.053346414181616977',
        },
        {
          at: '2026-11-02T00:00:00.000Z',
          dollars: '994.232651476530069222',
        },
        {
          at: '2026-11-03T00:00:00.000Z',
          dollars: '987.524181384109181683',
        },
        {
          at: '2026-11-04T00:00:00.000Z',
          dollars: '973.67285099307651511',
        },
        {
          at: '2026-11-05T00:00:00.000Z',
          dollars: '955.800341079329894507',
        },
        {
          at: '2026-11-06T00:00:00.000Z',
          dollars: '979.276287110291840723',
        },
        {
          at: '2026-11-07T00:00:00.000Z',
          dollars: '974.892561360624854247',
        },
        {
          at: '2026-11-08T00:00:00.000Z',
          dollars: '984.888669187623529872',
        },
        {
          at: '2026-11-09T00:00:00.000Z',
          dollars: '990.368872169050517355',
        },
        {
          at: '2026-11-10T00:00:00.000Z',
          dollars: '989.340892948376280416',
        },
        {
          at: '2026-11-11T00:00:00.000Z',
          dollars: '984.197900063977154947',
        },
        {
          at: '2026-11-12T00:00:00.000Z',
          dollars: '1003.188069605292719675',
        },
        {
          at: '2026-11-13T00:00:00.000Z',
          dollars: '1013.247392206968098224',
        },
        {
          at: '2026-11-14T00:00:00.000Z',
          dollars: '1036.710731509982136619',
        },
        {
          at: '2026-11-15T00:00:00.000Z',
          dollars: '1036.617771786480931597',
        },
        {
          at: '2026-11-16T00:00:00.000Z',
          dollars: '1054.282099962454396746',
        },
        {
          at: '2026-11-17T00:00:00.000Z',
          dollars: '1061.179925549379704938',
        },
        {
          at: '2026-11-18T00:00:00.000Z',
          dollars: '1023.561982102954877998',
        },
        {
          at: '2026-11-19T00:00:00.000Z',
          dollars: '1029.101739560996950497',
        },
        {
          at: '2026-11-20T00:00:00.000Z',
          dollars: '1027.103716065309563209',
        },
        {
          at: '2026-11-21T00:00:00.000Z',
          dollars: '1042.438775765597642763',
        },
        {
          at: '2026-11-22T00:00:00.000Z',
          dollars: '1028.646113148310258204',
        },
        {
          at: '2026-11-23T00:00:00.000Z',
          dollars: '1020.914605679167699037',
        },
        {
          at: '2026-11-24T00:00:00.000Z',
          dollars: '1012.593297120995602055',
        },
        {
          at: '2026-11-25T00:00:00.000Z',
          dollars: '999.688496601646720647',
        },
        {
          at: '2026-11-26T00:00:00.000Z',
          dollars: '1032.720555778357306396',
        },
        {
          at: '2026-11-27T00:00:00.000Z',
          dollars: '1040.046357787159491379',
        },
        {
          at: '2026-11-28T00:00:00.000Z',
          dollars: '1037.15840203142703771',
        },
        {
          at: '2026-11-29T00:00:00.000Z',
          dollars: '1047.47297642846338547',
        },
        {
          at: '2026-11-30T00:00:00.000Z',
          dollars: '1042.168520893745329207',
        },
        {
          at: '2026-12-01T00:00:00.000Z',
          dollars: '1042.052904839853671291',
        },
        {
          at: '2026-12-02T00:00:00.000Z',
          dollars: '1029.156770881464922779',
        },
        {
          at: '2026-12-03T00:00:00.000Z',
          dollars: '1030.851730105185688103',
        },
        {
          at: '2026-12-04T00:00:00.000Z',
          dollars: '1039.950129619397644765',
        },
        {
          at: '2026-12-05T00:00:00.000Z',
          dollars: '1041.20711063867190725',
        },
        {
          at: '2026-12-06T00:00:00.000Z',
          dollars: '1038.194891782009050929',
        },
        {
          at: '2026-12-07T00:00:00.000Z',
          dollars: '1037.52583156518426138',
        },
        {
          at: '2026-12-08T00:00:00.000Z',
          dollars: '1038.688030557083997352',
        },
        {
          at: '2026-12-09T00:00:00.000Z',
          dollars: '1027.523065769046582009',
        },
        {
          at: '2026-12-10T00:00:00.000Z',
          dollars: '1012.206441097122126417',
        },
        {
          at: '2026-12-11T00:00:00.000Z',
          dollars: '1009.849492574396245422',
        },
        {
          at: '2026-12-12T00:00:00.000Z',
          dollars: '1009.002792554738859103',
        },
        {
          at: '2026-12-13T00:00:00.000Z',
          dollars: '1015.543509083340613544',
        },
        {
          at: '2026-12-14T00:00:00.000Z',
          dollars: '1003.410411625535563022',
        },
        {
          at: '2026-12-15T00:00:00.000Z',
          dollars: '990.202631518377841667',
        },
        {
          at: '2026-12-16T00:00:00.000Z',
          dollars: '996.537293827125895878',
        },
        {
          at: '2026-12-17T00:00:00.000Z',
          dollars: '978.663374951994804837',
        },
        {
          at: '2026-12-18T00:00:00.000Z',
          dollars: '957.837035026965768792',
        },
        {
          at: '2026-12-19T00:00:00.000Z',
          dollars: '960.36630363155343645',
        },
        {
          at: '2026-12-20T00:00:00.000Z',
          dollars: '950.321424369087347467',
        },
        {
          at: '2026-12-21T00:00:00.000Z',
          dollars: '958.989916670141900721',
        },
        {
          at: '2026-12-22T00:00:00.000Z',
          dollars: '961.756152045636047957',
        },
        {
          at: '2026-12-23T00:00:00.000Z',
          dollars: '956.996413124981271633',
        },
        {
          at: '2026-12-24T00:00:00.000Z',
          dollars: '970.592321234382943294',
        },
        {
          at: '2026-12-25T00:00:00.000Z',
          dollars: '983.68626318024114169',
        },
        {
          at: '2026-12-26T00:00:00.000Z',
          dollars: '992.988355208986607158',
        },
        {
          at: '2026-12-27T00:00:00.000Z',
          dollars: '1014.944785096530718963',
        },
        {
          at: '2026-12-28T00:00:00.000Z',
          dollars: '1025.229196102074902272',
        },
        {
          at: '2026-12-29T00:00:00.000Z',
          dollars: '1053.909611484764122421',
        },
        {
          at: '2026-12-30T00:00:00.000Z',
          dollars: '1051.793512055174386646',
        },
        {
          at: '2026-12-30T08:00:00.000Z',
          dollars: '1048.077239931183252927',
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
          words:
            'You buy and sell at once, so each order costs half the gap between buyers and sellers. It is as wide as when we last looked, at most six hours ago.',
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
            '2 trades on 1 market are left out, because nobody can follow them here or because they are too small to change the answer: 1.8% of all they traded.',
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
        {
          what: 'falls_between',
          count: null,
          words:
            'How deep you were down between two looks. We look every hour, after every order and after every payment. With every price in between at its worst at once it was 11.7%.',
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
        'Following them with $1,000 for 90 days would have left you $824.70 after costs, and between $818.53 and $827.80 depending on what the price did in the 10 seconds before your order.',
        'They themselves made 16%, which is $160.65 on your money.',
        'The same money in Bitcoin, bought once and left alone, would have become $920.40.',
        'What took the most on the way to you: the exchange’s fee, $149.95.',
        'Begun on 12 different days of that time, none would have left you with more than you had.',
        'On the way you would have been down 17.6% from the highest point.',
      ],
      money: '1000',
      left: '824.705798267510793556',
      between: {
        least: '818.531432263770222562',
        most: '827.804179426078192303',
      },
      trader: {
        made: '0.160651120630822627',
        onYourMoney: '160.651120630822627',
      },
      inBitcoin: '920.406554503150306374',
      steps: [
        {
          step: 'not_followed',
          amount: '0.004505827531784948',
        },
        {
          step: 'start',
          amount: '-1.573147928101610582',
        },
        {
          step: 'small',
          amount: '-0.077446275435770334',
        },
        {
          step: 'limits',
          amount: '0',
        },
        {
          step: 'later',
          amount: '-4.340963983188896993',
        },
        {
          step: 'gap',
          amount: '-70.959527934146337142',
        },
        {
          step: 'exchange_fee',
          amount: '-149.953439184984989533',
        },
        {
          step: 'app_fee',
          amount: '-109.045302884986013808',
        },
      ],
      began: '1160.651120630822627',
      paid: {
        exchangeFees: '201.39364',
        appFees: '111.885197',
        funding: '0.184018205275424377',
      },
      orders: {
        sent: 662,
        dollars: '447542.128312346237882907',
        closed: 331,
        closedWithGain: 101,
        tooSmall: 0,
        limited: 0,
      },
      guessed: null,
      worstFall: '0.175294201732489207',
      worstFallAtMost: '0.175520438233010755',
      stoppedAt: null,
      delays: [
        {
          seconds: 0,
          left: '827.804179426078192303',
          least: '827.804179426078192303',
        },
        {
          seconds: 5,
          left: '825.818699335894856125',
          least: '821.576603643037066312',
        },
        {
          seconds: 30,
          left: '819.743617822158689798',
          least: '808.322867669858621335',
        },
        {
          seconds: 300,
          left: '787.972381784255126962',
          least: '746.72908752368554065',
        },
      ],
      starts: [
        {
          from: '2026-10-01T08:00:00.000Z',
          left: '824.705798267510793556',
        },
        {
          from: '2026-10-08T06:00:00.000Z',
          left: '850.75404788339738305',
        },
        {
          from: '2026-10-15T04:00:00.000Z',
          left: '854.389586135318116574',
        },
        {
          from: '2026-10-22T02:00:00.000Z',
          left: '870.80946375996634323',
        },
        {
          from: '2026-10-29T00:00:00.000Z',
          left: '883.468998465291401788',
        },
        {
          from: '2026-11-04T22:00:00.000Z',
          left: '897.48773283535477031',
        },
        {
          from: '2026-11-11T20:00:00.000Z',
          left: '916.780345721467458559',
        },
        {
          from: '2026-11-18T18:00:00.000Z',
          left: '920.38748318292932661',
        },
        {
          from: '2026-11-25T16:00:00.000Z',
          left: '944.614303939073207916',
        },
        {
          from: '2026-12-02T14:00:00.000Z',
          left: '959.010795964554003987',
        },
        {
          from: '2026-12-09T12:00:00.000Z',
          left: '971.323904744171252628',
        },
        {
          from: '2026-12-16T10:00:00.000Z',
          left: '991.171039573782417934',
        },
      ],
      enough: '20',
      worth: [
        {
          at: '2026-10-02T00:00:00.000Z',
          dollars: '998.686271959667926898',
        },
        {
          at: '2026-10-03T00:00:00.000Z',
          dollars: '991.809220022396746585',
        },
        {
          at: '2026-10-04T00:00:00.000Z',
          dollars: '984.838712698281315812',
        },
        {
          at: '2026-10-05T00:00:00.000Z',
          dollars: '982.777218008525692971',
        },
        {
          at: '2026-10-06T00:00:00.000Z',
          dollars: '976.944071434504533549',
        },
        {
          at: '2026-10-07T00:00:00.000Z',
          dollars: '975.160801150580525488',
        },
        {
          at: '2026-10-08T00:00:00.000Z',
          dollars: '970.525231237283727975',
        },
        {
          at: '2026-10-09T00:00:00.000Z',
          dollars: '967.364539577258191282',
        },
        {
          at: '2026-10-10T00:00:00.000Z',
          dollars: '966.644696502891139991',
        },
        {
          at: '2026-10-11T00:00:00.000Z',
          dollars: '967.504000035411545117',
        },
        {
          at: '2026-10-12T00:00:00.000Z',
          dollars: '965.647346671203707092',
        },
        {
          at: '2026-10-13T00:00:00.000Z',
          dollars: '964.305345226198696065',
        },
        {
          at: '2026-10-14T00:00:00.000Z',
          dollars: '962.094893936093232033',
        },
        {
          at: '2026-10-15T00:00:00.000Z',
          dollars: '965.24623935323544831',
        },
        {
          at: '2026-10-16T00:00:00.000Z',
          dollars: '964.759528271025536267',
        },
        {
          at: '2026-10-17T00:00:00.000Z',
          dollars: '963.832306934002809362',
        },
        {
          at: '2026-10-18T00:00:00.000Z',
          dollars: '959.432669783904128811',
        },
        {
          at: '2026-10-19T00:00:00.000Z',
          dollars: '958.549557949951149827',
        },
        {
          at: '2026-10-20T00:00:00.000Z',
          dollars: '955.561347178951715933',
        },
        {
          at: '2026-10-21T00:00:00.000Z',
          dollars: '947.751460516234330114',
        },
        {
          at: '2026-10-22T00:00:00.000Z',
          dollars: '948.657498318839609122',
        },
        {
          at: '2026-10-23T00:00:00.000Z',
          dollars: '944.619318910759100051',
        },
        {
          at: '2026-10-24T00:00:00.000Z',
          dollars: '942.723661704917209704',
        },
        {
          at: '2026-10-25T00:00:00.000Z',
          dollars: '941.067041877769743837',
        },
        {
          at: '2026-10-26T00:00:00.000Z',
          dollars: '937.849798115424706899',
        },
        {
          at: '2026-10-27T00:00:00.000Z',
          dollars: '934.02964800251676045',
        },
        {
          at: '2026-10-28T00:00:00.000Z',
          dollars: '935.285379131217023732',
        },
        {
          at: '2026-10-29T00:00:00.000Z',
          dollars: '933.495855965282931143',
        },
        {
          at: '2026-10-30T00:00:00.000Z',
          dollars: '924.602906905125847556',
        },
        {
          at: '2026-10-31T00:00:00.000Z',
          dollars: '921.170746918734759814',
        },
        {
          at: '2026-11-01T00:00:00.000Z',
          dollars: '922.317537202902358704',
        },
        {
          at: '2026-11-02T00:00:00.000Z',
          dollars: '922.833288677722868549',
        },
        {
          at: '2026-11-03T00:00:00.000Z',
          dollars: '919.68941645443676291',
        },
        {
          at: '2026-11-04T00:00:00.000Z',
          dollars: '919.051449760280477737',
        },
        {
          at: '2026-11-05T00:00:00.000Z',
          dollars: '918.911766290748970576',
        },
        {
          at: '2026-11-06T00:00:00.000Z',
          dollars: '916.848668613121561641',
        },
        {
          at: '2026-11-07T00:00:00.000Z',
          dollars: '914.318426971590959329',
        },
        {
          at: '2026-11-08T00:00:00.000Z',
          dollars: '914.690761780088395693',
        },
        {
          at: '2026-11-09T00:00:00.000Z',
          dollars: '912.049597533996469124',
        },
        {
          at: '2026-11-10T00:00:00.000Z',
          dollars: '907.42262236623724144',
        },
        {
          at: '2026-11-11T00:00:00.000Z',
          dollars: '903.438269353775758447',
        },
        {
          at: '2026-11-12T00:00:00.000Z',
          dollars: '899.177374078113467628',
        },
        {
          at: '2026-11-13T00:00:00.000Z',
          dollars: '900.6133085653984559',
        },
        {
          at: '2026-11-14T00:00:00.000Z',
          dollars: '902.993971740826959573',
        },
        {
          at: '2026-11-15T00:00:00.000Z',
          dollars: '902.694370894429035075',
        },
        {
          at: '2026-11-16T00:00:00.000Z',
          dollars: '902.87971005064570621',
        },
        {
          at: '2026-11-17T00:00:00.000Z',
          dollars: '899.393987366153168126',
        },
        {
          at: '2026-11-18T00:00:00.000Z',
          dollars: '898.46441718681701264',
        },
        {
          at: '2026-11-19T00:00:00.000Z',
          dollars: '895.031195989774819524',
        },
        {
          at: '2026-11-20T00:00:00.000Z',
          dollars: '891.383421727538457385',
        },
        {
          at: '2026-11-21T00:00:00.000Z',
          dollars: '888.507335806494517656',
        },
        {
          at: '2026-11-22T00:00:00.000Z',
          dollars: '884.93688356126361691',
        },
        {
          at: '2026-11-23T00:00:00.000Z',
          dollars: '883.869177543368689737',
        },
        {
          at: '2026-11-24T00:00:00.000Z',
          dollars: '880.242753456135498604',
        },
        {
          at: '2026-11-25T00:00:00.000Z',
          dollars: '875.424302594830099002',
        },
        {
          at: '2026-11-26T00:00:00.000Z',
          dollars: '872.417110651113663894',
        },
        {
          at: '2026-11-27T00:00:00.000Z',
          dollars: '870.679508887577687045',
        },
        {
          at: '2026-11-28T00:00:00.000Z',
          dollars: '870.025953510051184817',
        },
        {
          at: '2026-11-29T00:00:00.000Z',
          dollars: '867.452748086484828474',
        },
        {
          at: '2026-11-30T00:00:00.000Z',
          dollars: '866.53097963917401378',
        },
        {
          at: '2026-12-01T00:00:00.000Z',
          dollars: '864.827714499778996645',
        },
        {
          at: '2026-12-02T00:00:00.000Z',
          dollars: '862.449043913809463292',
        },
        {
          at: '2026-12-03T00:00:00.000Z',
          dollars: '859.746854888117499301',
        },
        {
          at: '2026-12-04T00:00:00.000Z',
          dollars: '856.859998298017187021',
        },
        {
          at: '2026-12-05T00:00:00.000Z',
          dollars: '853.11267894284791256',
        },
        {
          at: '2026-12-06T00:00:00.000Z',
          dollars: '854.24140708987155135',
        },
        {
          at: '2026-12-07T00:00:00.000Z',
          dollars: '852.603698103568833661',
        },
        {
          at: '2026-12-08T00:00:00.000Z',
          dollars: '849.097391097962624458',
        },
        {
          at: '2026-12-09T00:00:00.000Z',
          dollars: '848.40849913361222188',
        },
        {
          at: '2026-12-10T00:00:00.000Z',
          dollars: '847.995632949670688763',
        },
        {
          at: '2026-12-11T00:00:00.000Z',
          dollars: '848.946451279856707491',
        },
        {
          at: '2026-12-12T00:00:00.000Z',
          dollars: '846.628362844795081133',
        },
        {
          at: '2026-12-13T00:00:00.000Z',
          dollars: '844.196611386521269029',
        },
        {
          at: '2026-12-14T00:00:00.000Z',
          dollars: '839.878067524083180125',
        },
        {
          at: '2026-12-15T00:00:00.000Z',
          dollars: '837.027072801200042928',
        },
        {
          at: '2026-12-16T00:00:00.000Z',
          dollars: '832.449577211681386713',
        },
        {
          at: '2026-12-17T00:00:00.000Z',
          dollars: '832.213489468527049364',
        },
        {
          at: '2026-12-18T00:00:00.000Z',
          dollars: '833.158840899748882615',
        },
        {
          at: '2026-12-19T00:00:00.000Z',
          dollars: '831.933024522781905502',
        },
        {
          at: '2026-12-20T00:00:00.000Z',
          dollars: '830.477901253301254978',
        },
        {
          at: '2026-12-21T00:00:00.000Z',
          dollars: '830.641996029519596687',
        },
        {
          at: '2026-12-22T00:00:00.000Z',
          dollars: '831.912604299522718315',
        },
        {
          at: '2026-12-23T00:00:00.000Z',
          dollars: '829.831052994233155753',
        },
        {
          at: '2026-12-24T00:00:00.000Z',
          dollars: '829.702213897191067509',
        },
        {
          at: '2026-12-25T00:00:00.000Z',
          dollars: '829.892770428110505066',
        },
        {
          at: '2026-12-26T00:00:00.000Z',
          dollars: '831.388396646151670781',
        },
        {
          at: '2026-12-27T00:00:00.000Z',
          dollars: '831.156439176737797534',
        },
        {
          at: '2026-12-28T00:00:00.000Z',
          dollars: '828.822467030716249799',
        },
        {
          at: '2026-12-29T00:00:00.000Z',
          dollars: '826.563330980754008817',
        },
        {
          at: '2026-12-30T00:00:00.000Z',
          dollars: '825.191795202177855795',
        },
        {
          at: '2026-12-30T08:00:00.000Z',
          dollars: '824.705798267510793556',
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
          words:
            'You buy and sell at once, so each order costs half the gap between buyers and sellers. It is as wide as when we last looked, at most six hours ago.',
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
        {
          what: 'falls_between',
          count: null,
          words:
            'How deep you were down between two looks. We look every hour, after every order and after every payment. With every price in between at its worst at once it was 17.6%.',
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
      inBitcoin: null,
      steps: [],
      began: null,
      paid: null,
      orders: null,
      guessed: null,
      worstFall: null,
      worstFallAtMost: null,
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
