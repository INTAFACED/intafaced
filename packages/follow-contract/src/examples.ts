import type { Look } from './schemas.js';

/**
 * Three looks as the service answers them, for the screen and its pictures. The traders are made up, and so are their addresses and prices.
 * - `holder`: the trader gained, and whoever followed gained much less.
 * - `scalper`: the trader gained, and whoever followed lost.
 * - `machine`: nobody can follow them.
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
    soFar: null,
    why: null,
    answer: {
      from: '2026-10-01T08:00:00.000Z',
      until: '2026-12-30T08:00:00.000Z',
      verdict: 'more',
      cannot: null,
      unsure: [],
      says: [
        'Following them 10 seconds later with $1,000 for 90 days would have left you $1,109.29 after costs, and between $1,026.29 and $1,255.42 by the worst and the best price each of your orders can have got.',
        'At their exact prices your $1,000 would have become $1,107. That gain is gone if your prices, in and out, are 0.09% worse on average.',
        'In their last 30 trades, since 13 Dec 2026, the price about 2 minutes later was 0.02% better for you on average.',
        'They themselves made 16.1%, which is $161.88 on your money.',
        'The same money in Bitcoin, bought once and left alone, would have become $1,287.19.',
        'What took the most on the way to you: the exchange’s fee, $36.11.',
        'What spared you the most: what they lost on positions they had before you came, $15.10.',
        'Begun on 12 different days of that time, 12 would surely have left you with more than you had.',
        'On the way you would have been down 12.4% from the highest point.',
      ],
      money: '1000',
      left: '1109.292679527010692583',
      between: {
        least: '1026.29056935723199904',
        most: '1255.420632530623589059',
      },
      atTheirs: {
        least: '1107.005317066517750918',
        most: '1107.005317066517750918',
        bears: {
          worse: '0.000982075995677204',
          more: false,
        },
      },
      later: {
        orders: 30,
        from: '2026-12-13T09:38:13.378Z',
        seconds: 116,
        worse: '-0.000251508438855049',
      },
      trader: {
        made: '0.161882060662878763',
        onYourMoney: '161.882060662878763',
      },
      inBitcoin: '1287.19550760617912393',
      steps: [
        {
          step: 'not_followed',
          amount: '0.00212599066727667',
        },
        {
          step: 'start',
          amount: '15.105861674214892453',
        },
        {
          step: 'small',
          amount: '-0.042331296307514761',
        },
        {
          step: 'limits',
          amount: '0',
        },
        {
          step: 'later',
          amount: '2.482079004519661537',
        },
        {
          step: 'gap',
          amount: '-4.647426643742544723',
        },
        {
          step: 'exchange_fee',
          amount: '-36.117253267658044532',
        },
        {
          step: 'app_fee',
          amount: '-29.372436597561797061',
        },
      ],
      began: '1161.882060662878763',
      paid: {
        exchangeFees: '47.363307',
        appFees: '26.312922',
        funding: '3.217879804578009313',
      },
      orders: {
        sent: 122,
        dollars: '105251.926855665404723832',
        closed: 61,
        closedWithGain: 32,
        tooSmall: 0,
        limited: 0,
      },
      guessed: null,
      worstFall: '0.123092116475639452',
      worstFallAtMost: '0.123112909469161172',
      sharpest: {
        market: 'SOL',
        at: '2026-10-21T20:00:00.000Z',
        part: '0.00800000000000087',
      },
      stoppedAt: null,
      forcedAt: null,
      delays: [
        {
          seconds: 0,
          left: '1107.005317066517750918',
          least: '1107.005317066517750918',
          gain: true,
        },
        {
          seconds: 5,
          left: '1108.448468706771420239',
          least: '1026.343639670445398933',
          gain: true,
        },
        {
          seconds: 30,
          left: '1114.504992346260165615',
          least: '1026.206406989756115932',
          gain: true,
        },
        {
          seconds: 300,
          left: '1137.895379599380050292',
          least: '1021.04948419865786217',
          gain: true,
        },
      ],
      starts: [
        {
          from: '2026-10-01T08:00:00.000Z',
          left: '1109.292679527010692583',
          least: '1026.29056935723199904',
          gain: true,
        },
        {
          from: '2026-10-08T06:00:00.000Z',
          left: '1126.458010772682303692',
          least: '1052.390541881522677263',
          gain: true,
        },
        {
          from: '2026-10-15T04:00:00.000Z',
          left: '1086.051671253988771661',
          least: '1025.085105321706330864',
          gain: true,
        },
        {
          from: '2026-10-22T02:00:00.000Z',
          left: '1182.387707721983950931',
          least: '1116.860324647076496272',
          gain: true,
        },
        {
          from: '2026-10-29T00:00:00.000Z',
          left: '1187.720389262597297984',
          least: '1132.689819566359977627',
          gain: true,
        },
        {
          from: '2026-11-04T22:00:00.000Z',
          left: '1196.194671181082145946',
          least: '1163.024260148347693938',
          gain: true,
        },
        {
          from: '2026-11-11T20:00:00.000Z',
          left: '1114.265706872702979789',
          least: '1083.757488780605912611',
          gain: true,
        },
        {
          from: '2026-11-18T18:00:00.000Z',
          left: '1094.783388392786562325',
          least: '1068.375915977481302788',
          gain: true,
        },
        {
          from: '2026-11-25T16:00:00.000Z',
          left: '1112.501443831302869269',
          least: '1090.327301819459055174',
          gain: true,
        },
        {
          from: '2026-12-02T14:00:00.000Z',
          left: '1050.475221540635533395',
          least: '1033.478116434050606153',
          gain: true,
        },
        {
          from: '2026-12-09T12:00:00.000Z',
          left: '1045.570736016937263214',
          least: '1031.782201731126088447',
          gain: true,
        },
        {
          from: '2026-12-16T10:00:00.000Z',
          left: '1066.033846016236733838',
          least: '1054.954680986190967139',
          gain: true,
        },
      ],
      enough: '20',
      worth: [
        {
          at: '2026-10-02T00:00:00.000Z',
          dollars: '1000',
          bitcoin: '999.247433749649211226',
        },
        {
          at: '2026-10-03T00:00:00.000Z',
          dollars: '1000',
          bitcoin: '1002.141213305892136044',
        },
        {
          at: '2026-10-04T00:00:00.000Z',
          dollars: '1003.88941138205028108',
          bitcoin: '996.508233951188300851',
        },
        {
          at: '2026-10-05T00:00:00.000Z',
          dollars: '1011.215902309979169457',
          bitcoin: '1011.532170863858976104',
        },
        {
          at: '2026-10-06T00:00:00.000Z',
          dollars: '1015.801349406733936391',
          bitcoin: '1023.376506203933763054',
        },
        {
          at: '2026-10-07T00:00:00.000Z',
          dollars: '1015.518076309444334796',
          bitcoin: '1031.486185141492202233',
        },
        {
          at: '2026-10-08T00:00:00.000Z',
          dollars: '1005.139436368542839513',
          bitcoin: '1058.286529237651048152',
        },
        {
          at: '2026-10-09T00:00:00.000Z',
          dollars: '998.074269762044069659',
          bitcoin: '1063.151228065422823455',
        },
        {
          at: '2026-10-10T00:00:00.000Z',
          dollars: '986.167203719548380307',
          bitcoin: '1076.464362920753796887',
        },
        {
          at: '2026-10-11T00:00:00.000Z',
          dollars: '971.175976468222787935',
          bitcoin: '1095.072369756689134645',
        },
        {
          at: '2026-10-12T00:00:00.000Z',
          dollars: '982.722396814108370363',
          bitcoin: '1081.315088001670763676',
        },
        {
          at: '2026-10-13T00:00:00.000Z',
          dollars: '1001.308627612270197943',
          bitcoin: '1088.705182901462842602',
        },
        {
          at: '2026-10-14T00:00:00.000Z',
          dollars: '1033.808966794657837545',
          bitcoin: '1104.43695688101316121',
        },
        {
          at: '2026-10-15T00:00:00.000Z',
          dollars: '1028.874637743060021446',
          bitcoin: '1122.002332542828181008',
        },
        {
          at: '2026-10-16T00:00:00.000Z',
          dollars: '1022.028256641274975217',
          bitcoin: '1144.102719052569343912',
        },
        {
          at: '2026-10-17T00:00:00.000Z',
          dollars: '1009.646078677103433657',
          bitcoin: '1136.832150169706401391',
        },
        {
          at: '2026-10-18T00:00:00.000Z',
          dollars: '1010.874730696532131271',
          bitcoin: '1141.676502072806445759',
        },
        {
          at: '2026-10-19T00:00:00.000Z',
          dollars: '986.418310147880414082',
          bitcoin: '1155.407231695227784585',
        },
        {
          at: '2026-10-20T00:00:00.000Z',
          dollars: '977.428378863871951556',
          bitcoin: '1135.400726195689065269',
        },
        {
          at: '2026-10-21T00:00:00.000Z',
          dollars: '946.849913042517781392',
          bitcoin: '1153.505558334192241405',
        },
        {
          at: '2026-10-22T00:00:00.000Z',
          dollars: '944.110465702070839672',
          bitcoin: '1130.218386363380610907',
        },
        {
          at: '2026-10-23T00:00:00.000Z',
          dollars: '938.254307112651636804',
          bitcoin: '1138.053210508036669728',
        },
        {
          at: '2026-10-24T00:00:00.000Z',
          dollars: '952.370139208075996525',
          bitcoin: '1104.315840485329119758',
        },
        {
          at: '2026-10-25T00:00:00.000Z',
          dollars: '940.497786590584001049',
          bitcoin: '1091.286810540723313448',
        },
        {
          at: '2026-10-26T00:00:00.000Z',
          dollars: '922.325559354343991337',
          bitcoin: '1096.140883129367480794',
        },
        {
          at: '2026-10-27T00:00:00.000Z',
          dollars: '926.765148641411267174',
          bitcoin: '1098.403630684377577177',
        },
        {
          at: '2026-10-28T00:00:00.000Z',
          dollars: '934.102036817090360814',
          bitcoin: '1095.139081105341161885',
        },
        {
          at: '2026-10-29T00:00:00.000Z',
          dollars: '944.015858896586217291',
          bitcoin: '1103.450740590258378708',
        },
        {
          at: '2026-10-30T00:00:00.000Z',
          dollars: '934.046984706991534853',
          bitcoin: '1119.179824627731284142',
        },
        {
          at: '2026-10-31T00:00:00.000Z',
          dollars: '951.698811141468492069',
          bitcoin: '1121.468498504343844224',
        },
        {
          at: '2026-11-01T00:00:00.000Z',
          dollars: '949.696801781749020127',
          bitcoin: '1120.955740247048936797',
        },
        {
          at: '2026-11-02T00:00:00.000Z',
          dollars: '931.700146321787254316',
          bitcoin: '1150.927638870196321578',
        },
        {
          at: '2026-11-03T00:00:00.000Z',
          dollars: '964.188736693950367055',
          bitcoin: '1154.236047072175921896',
        },
        {
          at: '2026-11-04T00:00:00.000Z',
          dollars: '944.390203600072479387',
          bitcoin: '1152.028751149153322727',
        },
        {
          at: '2026-11-05T00:00:00.000Z',
          dollars: '931.030870773145204129',
          bitcoin: '1178.786254527188287226',
        },
        {
          at: '2026-11-06T00:00:00.000Z',
          dollars: '927.409597623625497133',
          bitcoin: '1184.191379300815834938',
        },
        {
          at: '2026-11-07T00:00:00.000Z',
          dollars: '931.486128023038396379',
          bitcoin: '1173.495720180078373004',
        },
        {
          at: '2026-11-08T00:00:00.000Z',
          dollars: '937.260512908277895454',
          bitcoin: '1165.297061407200153982',
        },
        {
          at: '2026-11-09T00:00:00.000Z',
          dollars: '960.493419835970084727',
          bitcoin: '1165.083046603113087715',
        },
        {
          at: '2026-11-10T00:00:00.000Z',
          dollars: '977.403144815087226542',
          bitcoin: '1160.575153582568644407',
        },
        {
          at: '2026-11-11T00:00:00.000Z',
          dollars: '980.331667674403759568',
          bitcoin: '1166.374597231183848407',
        },
        {
          at: '2026-11-12T00:00:00.000Z',
          dollars: '963.092499813390412129',
          bitcoin: '1141.144308670238638685',
        },
        {
          at: '2026-11-13T00:00:00.000Z',
          dollars: '1002.862413651770418841',
          bitcoin: '1134.952364831238310206',
        },
        {
          at: '2026-11-14T00:00:00.000Z',
          dollars: '993.126515213230648563',
          bitcoin: '1115.699222493736630638',
        },
        {
          at: '2026-11-15T00:00:00.000Z',
          dollars: '989.336175005322543324',
          bitcoin: '1112.92587962630990013',
        },
        {
          at: '2026-11-16T00:00:00.000Z',
          dollars: '995.496384239568523174',
          bitcoin: '1126.074881152967514953',
        },
        {
          at: '2026-11-17T00:00:00.000Z',
          dollars: '1012.072746557349151559',
          bitcoin: '1153.96256298718536228',
        },
        {
          at: '2026-11-18T00:00:00.000Z',
          dollars: '1012.007375797460658522',
          bitcoin: '1160.434035236881402049',
        },
        {
          at: '2026-11-19T00:00:00.000Z',
          dollars: '1021.987597240145890173',
          bitcoin: '1160.689846014068045376',
        },
        {
          at: '2026-11-20T00:00:00.000Z',
          dollars: '1009.850172763117056911',
          bitcoin: '1149.937075381477381769',
        },
        {
          at: '2026-11-21T00:00:00.000Z',
          dollars: '1004.063896918785836273',
          bitcoin: '1149.828304605273519894',
        },
        {
          at: '2026-11-22T00:00:00.000Z',
          dollars: '990.69419670828983054',
          bitcoin: '1165.789208947147431297',
        },
        {
          at: '2026-11-23T00:00:00.000Z',
          dollars: '973.02081463547151385',
          bitcoin: '1161.757528167852008999',
        },
        {
          at: '2026-11-24T00:00:00.000Z',
          dollars: '975.752794487603059812',
          bitcoin: '1155.167419390753254929',
        },
        {
          at: '2026-11-25T00:00:00.000Z',
          dollars: '991.0495578797946424',
          bitcoin: '1144.558755719972861385',
        },
        {
          at: '2026-11-26T00:00:00.000Z',
          dollars: '997.129321885579034642',
          bitcoin: '1158.510213219937522367',
        },
        {
          at: '2026-11-27T00:00:00.000Z',
          dollars: '1005.088279999946337746',
          bitcoin: '1146.01931722245433387',
        },
        {
          at: '2026-11-28T00:00:00.000Z',
          dollars: '999.161060776861660879',
          bitcoin: '1157.398515323898850121',
        },
        {
          at: '2026-11-29T00:00:00.000Z',
          dollars: '991.887475538613929819',
          bitcoin: '1158.33348590842595761',
        },
        {
          at: '2026-11-30T00:00:00.000Z',
          dollars: '1001.614543353989861929',
          bitcoin: '1142.111175062314731706',
        },
        {
          at: '2026-12-01T00:00:00.000Z',
          dollars: '997.467474103474821069',
          bitcoin: '1151.757309242529155515',
        },
        {
          at: '2026-12-02T00:00:00.000Z',
          dollars: '1011.883904846249682792',
          bitcoin: '1169.780604786579461317',
        },
        {
          at: '2026-12-03T00:00:00.000Z',
          dollars: '1048.247491931806967265',
          bitcoin: '1177.502765504695879451',
        },
        {
          at: '2026-12-04T00:00:00.000Z',
          dollars: '1054.191760958466453001',
          bitcoin: '1182.857801498848854954',
        },
        {
          at: '2026-12-05T00:00:00.000Z',
          dollars: '1048.681438272839945818',
          bitcoin: '1174.171746834017116588',
        },
        {
          at: '2026-12-06T00:00:00.000Z',
          dollars: '1062.24354861827667612',
          bitcoin: '1198.281440673933220096',
        },
        {
          at: '2026-12-07T00:00:00.000Z',
          dollars: '1052.828588639528762844',
          bitcoin: '1209.32538770351852867',
        },
        {
          at: '2026-12-08T00:00:00.000Z',
          dollars: '1055.492680042229815968',
          bitcoin: '1208.098724183223769312',
        },
        {
          at: '2026-12-09T00:00:00.000Z',
          dollars: '1063.021179417553494474',
          bitcoin: '1220.830331649994108915',
        },
        {
          at: '2026-12-10T00:00:00.000Z',
          dollars: '1058.621178580205710316',
          bitcoin: '1205.967360313774615226',
        },
        {
          at: '2026-12-11T00:00:00.000Z',
          dollars: '1056.60770953321846721',
          bitcoin: '1204.408019721902934361',
        },
        {
          at: '2026-12-12T00:00:00.000Z',
          dollars: '1060.583085047860047915',
          bitcoin: '1207.159524557100983591',
        },
        {
          at: '2026-12-13T00:00:00.000Z',
          dollars: '1031.732210093673872697',
          bitcoin: '1209.91634973399108284',
        },
        {
          at: '2026-12-14T00:00:00.000Z',
          dollars: '1017.961363870998302603',
          bitcoin: '1223.490499228971989705',
        },
        {
          at: '2026-12-15T00:00:00.000Z',
          dollars: '1015.21086133553902565',
          bitcoin: '1206.211252386316467784',
        },
        {
          at: '2026-12-16T00:00:00.000Z',
          dollars: '1033.263229227389921846',
          bitcoin: '1227.776148701423851312',
        },
        {
          at: '2026-12-17T00:00:00.000Z',
          dollars: '1046.366317120279629413',
          bitcoin: '1211.530834611906890857',
        },
        {
          at: '2026-12-18T00:00:00.000Z',
          dollars: '1048.869520174529925877',
          bitcoin: '1227.517278727001197176',
        },
        {
          at: '2026-12-19T00:00:00.000Z',
          dollars: '1065.920274183873559258',
          bitcoin: '1235.566857895530954949',
        },
        {
          at: '2026-12-20T00:00:00.000Z',
          dollars: '1091.019010047870324865',
          bitcoin: '1272.542376205653410166',
        },
        {
          at: '2026-12-21T00:00:00.000Z',
          dollars: '1087.857271008227147349',
          bitcoin: '1291.509442659391322508',
        },
        {
          at: '2026-12-22T00:00:00.000Z',
          dollars: '1075.508880150030678202',
          bitcoin: '1289.553641905858204203',
        },
        {
          at: '2026-12-23T00:00:00.000Z',
          dollars: '1078.779048754257075204',
          bitcoin: '1292.273457936717247132',
        },
        {
          at: '2026-12-24T00:00:00.000Z',
          dollars: '1084.890269880883544734',
          bitcoin: '1297.352905519011873127',
        },
        {
          at: '2026-12-25T00:00:00.000Z',
          dollars: '1092.829649285621634967',
          bitcoin: '1305.08293438285556491',
        },
        {
          at: '2026-12-26T00:00:00.000Z',
          dollars: '1109.807583091797756305',
          bitcoin: '1301.841167515148335899',
        },
        {
          at: '2026-12-27T00:00:00.000Z',
          dollars: '1110.038344391091971026',
          bitcoin: '1300.113197803196917923',
        },
        {
          at: '2026-12-28T00:00:00.000Z',
          dollars: '1102.889619725707493102',
          bitcoin: '1283.469839905928427352',
        },
        {
          at: '2026-12-29T00:00:00.000Z',
          dollars: '1107.124093296131752981',
          bitcoin: '1299.83793477261419983',
        },
        {
          at: '2026-12-30T00:00:00.000Z',
          dollars: '1125.978604171548943201',
          bitcoin: '1286.265063846852738016',
        },
        {
          at: '2026-12-30T08:00:00.000Z',
          dollars: '1109.292679527010692583',
          bitcoin: '1287.19550760617912393',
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
            'The price after the delay lies on the line between their price and the next one that is known: a minute later in the last days, up to an hour later for older trades. The two ends take the worst and the best price of that minute or hour for every single order.',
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
            'The exchange takes no order below $10, unless it closes the whole position. A long with a stop needs a little more, so that its stop is still large enough when the price has fallen. What is too small waits until it is large enough.',
        },
        {
          what: 'share',
          value: '1',
          words:
            'Each new position gets the same part of your money as of theirs, by the money that stood behind their futures at that time.',
        },
        {
          what: 'limits',
          value: '1 / 3 / 0.5',
          words: 'At most all your money in one market and 3 times your money in all, and it ends when 50% of your money is lost.',
        },
        {
          what: 'at_start',
          value: 'leave',
          words: 'What they held before you came is left alone until they are out of it.',
        },
        {
          what: 'holding_cost',
          value: 'yes',
          words:
            'Holding costs you what it cost them in the same hour, by your size. Where that isn’t told, the exchange’s public rate of that hour counts.',
        },
        {
          what: 'closed_at_end',
          value: 'yes',
          words: 'What is still open at the end is closed at the last price, with its costs.',
        },
        {
          what: 'by_force',
          value: 'yes',
          words:
            'Once too little money is left behind your positions, the exchange closes all of them, by its rules of today. All your money there stands behind each of them, but for markets where a position has money of its own: there the lower end counts the least the exchange takes.',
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
          count: 91,
          words: 'For 91 of 121 trades of theirs only the prices of each quarter of an hour or hour are left.',
        },
        {
          what: 'falls_between',
          count: null,
          words:
            'How deep you were down between two looks. We look every hour, after every order and after every payment. With every price in between at its worst at once it was 12.4%.',
        },
      ],
    },
    askedAt: '2026-12-30T08:11:00.000Z',
    readAt: '2026-12-30T08:11:00.000Z',
    notToFollow: null,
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
    soFar: null,
    why: null,
    answer: {
      from: '2026-10-01T08:00:00.000Z',
      until: '2026-12-30T08:00:00.000Z',
      verdict: 'less',
      cannot: null,
      unsure: [],
      says: [
        'Following them 10 seconds later with $1,000 for 90 days would have left you $824.85 after costs, and between $629.74 and $985.94 by the worst and the best price each of your orders can have got.',
        'Already a loss at their exact prices: your $1,000 would have become $827.95. Being quicker wouldn’t have saved it.',
        'In their last 23 trades, since 27 Dec 2026, the price 29 seconds later was 0.02% worse for you on average.',
        'They themselves made 16%, which is $160.95 on your money.',
        'The same money in Bitcoin, bought once and left alone, would have become $1,287.19.',
        'What took the most on the way to you: the exchange’s fee, $149.99.',
        'Begun on 12 different days of that time, none would surely have left you with more than you had.',
        'On the way you would have been down 17.6% from the highest point.',
      ],
      money: '1000',
      left: '824.855744952120080936',
      between: {
        least: '629.744423063053286787',
        most: '985.943592371498310986',
      },
      atTheirs: {
        least: '827.952728755608977286',
        most: '827.952728755608977286',
        bears: null,
      },
      later: {
        orders: 23,
        from: '2026-12-27T00:06:37.517Z',
        seconds: 29,
        worse: '0.000184148717607593',
      },
      trader: {
        made: '0.160951227740714465',
        onYourMoney: '160.951227740714465',
      },
      inBitcoin: '1287.19550760617912393',
      steps: [
        {
          step: 'not_followed',
          amount: '-0.011622638339072892',
        },
        {
          step: 'start',
          amount: '-1.57393914506037494',
        },
        {
          step: 'small',
          amount: '-0.085483520264254104',
        },
        {
          step: 'limits',
          amount: '0',
        },
        {
          step: 'later',
          amount: '-4.326135880871833222',
        },
        {
          step: 'gap',
          amount: '-70.998077470867217219',
        },
        {
          step: 'exchange_fee',
          amount: '-149.99705447008307737',
        },
        {
          step: 'app_fee',
          amount: '-109.103169663108554317',
        },
      ],
      began: '1160.951227740714465',
      paid: {
        exchangeFees: '201.446138',
        appFees: '111.914375',
        funding: '0.184397374028890334',
      },
      orders: {
        sent: 662,
        dollars: '447658.815092626115888938',
        closed: 331,
        closedWithGain: 101,
        tooSmall: 0,
        limited: 0,
      },
      guessed: null,
      worstFall: '0.17514425504787992',
      worstFallAtMost: '0.175370376075604646',
      sharpest: {
        market: 'DOGE',
        at: '2026-10-31T07:00:00.000Z',
        part: '0.002600000004027851',
      },
      stoppedAt: null,
      forcedAt: null,
      delays: [
        {
          seconds: 0,
          left: '827.952728755608977286',
          least: '827.952728755608977286',
          gain: false,
        },
        {
          seconds: 5,
          left: '825.976813446627806365',
          least: '629.919000960095638151',
          gain: false,
        },
        {
          seconds: 30,
          left: '819.878106900260953033',
          least: '629.513966563688423974',
          gain: false,
        },
        {
          seconds: 300,
          left: '788.057634492143179552',
          least: '618.448650214173437246',
          gain: false,
        },
      ],
      starts: [
        {
          from: '2026-10-01T08:00:00.000Z',
          left: '824.855744952120080936',
          least: '629.744423063053286787',
          gain: false,
        },
        {
          from: '2026-10-08T06:00:00.000Z',
          left: '850.924559510451709257',
          least: '665.768407017407288548',
          gain: false,
        },
        {
          from: '2026-10-15T04:00:00.000Z',
          left: '854.521192701898701624',
          least: '693.365677408084745226',
          gain: false,
        },
        {
          from: '2026-10-22T02:00:00.000Z',
          left: '870.929720547799799507',
          least: '723.207494361719826689',
          gain: false,
        },
        {
          from: '2026-10-29T00:00:00.000Z',
          left: '883.601042842737643127',
          least: '755.876647620002851674',
          gain: false,
        },
        {
          from: '2026-11-04T22:00:00.000Z',
          left: '897.59908888789001682',
          least: '792.475175728375793755',
          gain: false,
        },
        {
          from: '2026-11-11T20:00:00.000Z',
          left: '916.887490322320734828',
          least: '829.141395198892845412',
          gain: false,
        },
        {
          from: '2026-11-18T18:00:00.000Z',
          left: '920.476651003454002021',
          least: '847.409063504744898291',
          gain: false,
        },
        {
          from: '2026-11-25T16:00:00.000Z',
          left: '944.686187289656171762',
          least: '883.422399478928158457',
          gain: false,
        },
        {
          from: '2026-12-02T14:00:00.000Z',
          left: '959.038295982666923535',
          least: '910.994035478914233358',
          gain: false,
        },
        {
          from: '2026-12-09T12:00:00.000Z',
          left: '971.36090051239625189',
          least: '937.205942357657678529',
          gain: false,
        },
        {
          from: '2026-12-16T10:00:00.000Z',
          left: '991.183812080907437927',
          least: '968.627792646153360258',
          gain: false,
        },
      ],
      enough: '20',
      worth: [
        {
          at: '2026-10-02T00:00:00.000Z',
          dollars: '998.687677602610084248',
          bitcoin: '999.247433749649211226',
        },
        {
          at: '2026-10-03T00:00:00.000Z',
          dollars: '991.811137705797429342',
          bitcoin: '1002.141213305892136044',
        },
        {
          at: '2026-10-04T00:00:00.000Z',
          dollars: '984.840630381681998569',
          bitcoin: '996.508233951188300851',
        },
        {
          at: '2026-10-05T00:00:00.000Z',
          dollars: '982.77928700053201464',
          bitcoin: '1011.532170863858976104',
        },
        {
          at: '2026-10-06T00:00:00.000Z',
          dollars: '976.94195441035554551',
          bitcoin: '1023.376506203933763054',
        },
        {
          at: '2026-10-07T00:00:00.000Z',
          dollars: '975.15956030811781827',
          bitcoin: '1031.486185141492202233',
        },
        {
          at: '2026-10-08T00:00:00.000Z',
          dollars: '970.527373812648042231',
          bitcoin: '1058.286529237651048152',
        },
        {
          at: '2026-10-09T00:00:00.000Z',
          dollars: '967.372982102148801173',
          bitcoin: '1063.151228065422823455',
        },
        {
          at: '2026-10-10T00:00:00.000Z',
          dollars: '966.652950474758911962',
          bitcoin: '1076.464362920753796887',
        },
        {
          at: '2026-10-11T00:00:00.000Z',
          dollars: '967.513529273196984716',
          bitcoin: '1095.072369756689134645',
        },
        {
          at: '2026-10-12T00:00:00.000Z',
          dollars: '965.661201760572637522',
          bitcoin: '1081.315088001670763676',
        },
        {
          at: '2026-10-13T00:00:00.000Z',
          dollars: '964.31723150906781668',
          bitcoin: '1088.705182901462842602',
        },
        {
          at: '2026-10-14T00:00:00.000Z',
          dollars: '962.105878560833855921',
          bitcoin: '1104.43695688101316121',
        },
        {
          at: '2026-10-15T00:00:00.000Z',
          dollars: '965.263492388263269847',
          bitcoin: '1122.002332542828181008',
        },
        {
          at: '2026-10-16T00:00:00.000Z',
          dollars: '964.776781306053357804',
          bitcoin: '1144.102719052569343912',
        },
        {
          at: '2026-10-17T00:00:00.000Z',
          dollars: '963.850469013187541065',
          bitcoin: '1136.832150169706401391',
        },
        {
          at: '2026-10-18T00:00:00.000Z',
          dollars: '959.45265630924240519',
          bitcoin: '1141.676502072806445759',
        },
        {
          at: '2026-10-19T00:00:00.000Z',
          dollars: '958.570598758118031008',
          bitcoin: '1155.407231695227784585',
        },
        {
          at: '2026-10-20T00:00:00.000Z',
          dollars: '955.590293903831242477',
          bitcoin: '1135.400726195689065269',
        },
        {
          at: '2026-10-21T00:00:00.000Z',
          dollars: '947.781334390529500157',
          bitcoin: '1153.505558334192241405',
        },
        {
          at: '2026-10-22T00:00:00.000Z',
          dollars: '948.693108213534234522',
          bitcoin: '1130.218386363380610907',
        },
        {
          at: '2026-10-23T00:00:00.000Z',
          dollars: '944.65414294942498963',
          bitcoin: '1138.053210508036669728',
        },
        {
          at: '2026-10-24T00:00:00.000Z',
          dollars: '942.758668067884324475',
          bitcoin: '1104.315840485329119758',
        },
        {
          at: '2026-10-25T00:00:00.000Z',
          dollars: '941.102369749726373817',
          bitcoin: '1091.286810540723313448',
        },
        {
          at: '2026-10-26T00:00:00.000Z',
          dollars: '937.88598059538499951',
          bitcoin: '1096.140883129367480794',
        },
        {
          at: '2026-10-27T00:00:00.000Z',
          dollars: '934.066815649572674388',
          bitcoin: '1098.403630684377577177',
        },
        {
          at: '2026-10-28T00:00:00.000Z',
          dollars: '935.325683513717573554',
          bitcoin: '1095.139081105341161885',
        },
        {
          at: '2026-10-29T00:00:00.000Z',
          dollars: '933.536160347783480965',
          bitcoin: '1103.450740590258378708',
        },
        {
          at: '2026-10-30T00:00:00.000Z',
          dollars: '924.645314573975074978',
          bitcoin: '1119.179824627731284142',
        },
        {
          at: '2026-10-31T00:00:00.000Z',
          dollars: '921.211453369440161254',
          bitcoin: '1121.468498504343844224',
        },
        {
          at: '2026-11-01T00:00:00.000Z',
          dollars: '922.36364694751768489',
          bitcoin: '1120.955740247048936797',
        },
        {
          at: '2026-11-02T00:00:00.000Z',
          dollars: '922.879212895349918497',
          bitcoin: '1150.927638870196321578',
        },
        {
          at: '2026-11-03T00:00:00.000Z',
          dollars: '919.738030320405587496',
          bitcoin: '1154.236047072175921896',
        },
        {
          at: '2026-11-04T00:00:00.000Z',
          dollars: '919.100544256258098489',
          bitcoin: '1152.028751149153322727',
        },
        {
          at: '2026-11-05T00:00:00.000Z',
          dollars: '918.962641980555429004',
          bitcoin: '1178.786254527188287226',
        },
        {
          at: '2026-11-06T00:00:00.000Z',
          dollars: '916.901704331742642945',
          bitcoin: '1184.191379300815834938',
        },
        {
          at: '2026-11-07T00:00:00.000Z',
          dollars: '914.371105474084277542',
          bitcoin: '1173.495720180078373004',
        },
        {
          at: '2026-11-08T00:00:00.000Z',
          dollars: '914.742667218222568452',
          bitcoin: '1165.297061407200153982',
        },
        {
          at: '2026-11-09T00:00:00.000Z',
          dollars: '912.105106155227164875',
          bitcoin: '1165.083046603113087715',
        },
        {
          at: '2026-11-10T00:00:00.000Z',
          dollars: '907.478130987467937191',
          bitcoin: '1160.575153582568644407',
        },
        {
          at: '2026-11-11T00:00:00.000Z',
          dollars: '903.494840880812944851',
          bitcoin: '1166.374597231183848407',
        },
        {
          at: '2026-11-12T00:00:00.000Z',
          dollars: '899.231600277215370617',
          bitcoin: '1141.144308670238638685',
        },
        {
          at: '2026-11-13T00:00:00.000Z',
          dollars: '900.67069167315245241',
          bitcoin: '1134.952364831238310206',
        },
        {
          at: '2026-11-14T00:00:00.000Z',
          dollars: '903.053728721589291367',
          bitcoin: '1115.699222493736630638',
        },
        {
          at: '2026-11-15T00:00:00.000Z',
          dollars: '902.754939412429940157',
          bitcoin: '1112.92587962630990013',
        },
        {
          at: '2026-11-16T00:00:00.000Z',
          dollars: '902.941423505721876507',
          bitcoin: '1126.074881152967514953',
        },
        {
          at: '2026-11-17T00:00:00.000Z',
          dollars: '899.461063946439860143',
          bitcoin: '1153.96256298718536228',
        },
        {
          at: '2026-11-18T00:00:00.000Z',
          dollars: '898.53315038945348862',
          bitcoin: '1160.434035236881402049',
        },
        {
          at: '2026-11-19T00:00:00.000Z',
          dollars: '895.098147488305361776',
          bitcoin: '1160.689846014068045376',
        },
        {
          at: '2026-11-20T00:00:00.000Z',
          dollars: '891.454220730500270831',
          bitcoin: '1149.937075381477381769',
        },
        {
          at: '2026-11-21T00:00:00.000Z',
          dollars: '888.586271829634261151',
          bitcoin: '1149.828304605273519894',
        },
        {
          at: '2026-11-22T00:00:00.000Z',
          dollars: '885.014426021857055031',
          bitcoin: '1165.789208947147431297',
        },
        {
          at: '2026-11-23T00:00:00.000Z',
          dollars: '883.948386960127224567',
          bitcoin: '1161.757528167852008999',
        },
        {
          at: '2026-11-24T00:00:00.000Z',
          dollars: '880.327470671641352305',
          bitcoin: '1155.167419390753254929',
        },
        {
          at: '2026-11-25T00:00:00.000Z',
          dollars: '875.522883105368578397',
          bitcoin: '1144.558755719972861385',
        },
        {
          at: '2026-11-26T00:00:00.000Z',
          dollars: '872.517113698388666354',
          bitcoin: '1158.510213219937522367',
        },
        {
          at: '2026-11-27T00:00:00.000Z',
          dollars: '870.779658814727177456',
          bitcoin: '1146.01931722245433387',
        },
        {
          at: '2026-11-28T00:00:00.000Z',
          dollars: '870.126188992006538568',
          bitcoin: '1157.398515323898850121',
        },
        {
          at: '2026-11-29T00:00:00.000Z',
          dollars: '867.558248723247432049',
          bitcoin: '1158.33348590842595761',
        },
        {
          at: '2026-11-30T00:00:00.000Z',
          dollars: '866.640795395116700855',
          bitcoin: '1142.111175062314731706',
        },
        {
          at: '2026-12-01T00:00:00.000Z',
          dollars: '864.935333531309473435',
          bitcoin: '1151.757309242529155515',
        },
        {
          at: '2026-12-02T00:00:00.000Z',
          dollars: '862.556662945339940082',
          bitcoin: '1169.780604786579461317',
        },
        {
          at: '2026-12-03T00:00:00.000Z',
          dollars: '859.858145080571742637',
          bitcoin: '1177.502765504695879451',
        },
        {
          at: '2026-12-04T00:00:00.000Z',
          dollars: '856.976966579127688665',
          bitcoin: '1182.857801498848854954',
        },
        {
          at: '2026-12-05T00:00:00.000Z',
          dollars: '853.230075046349321232',
          bitcoin: '1174.171746834017116588',
        },
        {
          at: '2026-12-06T00:00:00.000Z',
          dollars: '854.370572277296913332',
          bitcoin: '1198.281440673933220096',
        },
        {
          at: '2026-12-07T00:00:00.000Z',
          dollars: '852.732489930290879325',
          bitcoin: '1209.32538770351852867',
        },
        {
          at: '2026-12-08T00:00:00.000Z',
          dollars: '849.226302373309928051',
          bitcoin: '1208.098724183223769312',
        },
        {
          at: '2026-12-09T00:00:00.000Z',
          dollars: '848.534017715305284423',
          bitcoin: '1220.830331649994108915',
        },
        {
          at: '2026-12-10T00:00:00.000Z',
          dollars: '848.121298979437062838',
          bitcoin: '1205.967360313774615226',
        },
        {
          at: '2026-12-11T00:00:00.000Z',
          dollars: '849.073690562343160839',
          bitcoin: '1204.408019721902934361',
        },
        {
          at: '2026-12-12T00:00:00.000Z',
          dollars: '846.76244202131525362',
          bitcoin: '1207.159524557100983591',
        },
        {
          at: '2026-12-13T00:00:00.000Z',
          dollars: '844.331948263985181278',
          bitcoin: '1209.91634973399108284',
        },
        {
          at: '2026-12-14T00:00:00.000Z',
          dollars: '840.013404401547092374',
          bitcoin: '1223.490499228971989705',
        },
        {
          at: '2026-12-15T00:00:00.000Z',
          dollars: '837.163482543980397692',
          bitcoin: '1206.211252386316467784',
        },
        {
          at: '2026-12-16T00:00:00.000Z',
          dollars: '832.585830244979907659',
          bitcoin: '1227.776148701423851312',
        },
        {
          at: '2026-12-17T00:00:00.000Z',
          dollars: '832.352496180095265412',
          bitcoin: '1211.530834611906890857',
        },
        {
          at: '2026-12-18T00:00:00.000Z',
          dollars: '833.297847611317098663',
          bitcoin: '1227.517278727001197176',
        },
        {
          at: '2026-12-19T00:00:00.000Z',
          dollars: '832.071947586834428843',
          bitcoin: '1235.566857895530954949',
        },
        {
          at: '2026-12-20T00:00:00.000Z',
          dollars: '830.61672665684142997',
          bitcoin: '1272.542376205653410166',
        },
        {
          at: '2026-12-21T00:00:00.000Z',
          dollars: '830.780926082078923465',
          bitcoin: '1291.509442659391322508',
        },
        {
          at: '2026-12-22T00:00:00.000Z',
          dollars: '832.051668361099332905',
          bitcoin: '1289.553641905858204203',
        },
        {
          at: '2026-12-23T00:00:00.000Z',
          dollars: '829.97081087845838279',
          bitcoin: '1292.273457936717247132',
        },
        {
          at: '2026-12-24T00:00:00.000Z',
          dollars: '829.845743010969874031',
          bitcoin: '1297.352905519011873127',
        },
        {
          at: '2026-12-25T00:00:00.000Z',
          dollars: '830.036299541889311588',
          bitcoin: '1305.08293438285556491',
        },
        {
          at: '2026-12-26T00:00:00.000Z',
          dollars: '831.532689244909624459',
          bitcoin: '1301.841167515148335899',
        },
        {
          at: '2026-12-27T00:00:00.000Z',
          dollars: '831.305989519912197006',
          bitcoin: '1300.113197803196917923',
        },
        {
          at: '2026-12-28T00:00:00.000Z',
          dollars: '828.97232290477324824',
          bitcoin: '1283.469839905928427352',
        },
        {
          at: '2026-12-29T00:00:00.000Z',
          dollars: '826.713685128946476049',
          bitcoin: '1299.83793477261419983',
        },
        {
          at: '2026-12-30T00:00:00.000Z',
          dollars: '825.341741886787143175',
          bitcoin: '1286.265063846852738016',
        },
        {
          at: '2026-12-30T08:00:00.000Z',
          dollars: '824.855744952120080936',
          bitcoin: '1287.19550760617912393',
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
            'The price after the delay lies on the line between their price and the next one that is known: a minute later in the last days, up to an hour later for older trades. The two ends take the worst and the best price of that minute or hour for every single order.',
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
            'The exchange takes no order below $10, unless it closes the whole position. A long with a stop needs a little more, so that its stop is still large enough when the price has fallen. What is too small waits until it is large enough.',
        },
        {
          what: 'share',
          value: '1',
          words:
            'Each new position gets the same part of your money as of theirs, by the money that stood behind their futures at that time.',
        },
        {
          what: 'limits',
          value: '1 / 3 / 0.5',
          words: 'At most all your money in one market and 3 times your money in all, and it ends when 50% of your money is lost.',
        },
        {
          what: 'at_start',
          value: 'leave',
          words: 'What they held before you came is left alone until they are out of it.',
        },
        {
          what: 'holding_cost',
          value: 'yes',
          words:
            'Holding costs you what it cost them in the same hour, by your size. Where that isn’t told, the exchange’s public rate of that hour counts.',
        },
        {
          what: 'closed_at_end',
          value: 'yes',
          words: 'What is still open at the end is closed at the last price, with its costs.',
        },
        {
          what: 'by_force',
          value: 'yes',
          words:
            'Once too little money is left behind your positions, the exchange closes all of them, by its rules of today. All your money there stands behind each of them, but for markets where a position has money of its own: there the lower end counts the least the exchange takes.',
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
          words: 'For 539 of 662 trades of theirs only the prices of each quarter of an hour or hour are left.',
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
    notToFollow: null,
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
    soFar: {
      from: '2026-12-25T08:00:00.000Z',
      trades: 120,
      markets: 1,
      lastTradeAt: '2026-12-30T07:15:36.989Z',
      trader: {
        made: '-0.035766333667803526',
        onYourMoney: '-35.766333667803526',
      },
      madeSince: '2026-10-01T08:00:00.000Z',
    },
    why: null,
    answer: {
      from: '2026-12-25T08:00:00.000Z',
      until: '2026-12-30T08:00:00.000Z',
      verdict: 'cannot',
      cannot: 'too_little_known',
      unsure: [],
      says: [
        'You can’t follow them.',
        'They trade so often that your orders would always come too late. The exchange itself keeps less than two weeks of what they did.',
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
      forcedAt: null,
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
      ],
    },
    askedAt: '2026-12-30T08:11:00.000Z',
    readAt: '2026-12-30T08:11:00.000Z',
    notToFollow: 'They trade so often that a copy would always come too late. That can’t be followed.',
  },
};
