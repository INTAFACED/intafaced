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
    soFar: null,
    why: null,
    answer: {
      from: '2026-10-01T08:00:00.000Z',
      until: '2026-12-30T08:00:00.000Z',
      verdict: 'more',
      cannot: null,
      unsure: [],
      says: [
        'Following them with $1,000 for 90 days would have left you $1,100.17 after costs, and between $1,019.91 and $1,241.72 by the worst and the best price each of your orders can have got.',
        'They themselves made 37.1%, which is $371.13 on your money.',
        'The same money in Bitcoin, bought once and left alone, would have become $1,287.19.',
        'What took the most on the way to you: what they made with money and markets you can’t follow, $221.14.',
        'What spared you the most: what they lost on positions they had before you came, $14.92.',
        'Begun on 12 different days of that time, 12 would surely have left you with more than you had.',
        'On the way you would have been down 12.3% from the highest point.',
      ],
      money: '1000',
      left: '1100.17330709020389545',
      between: {
        least: '1019.917000931414210727',
        most: '1241.72047002846689995',
      },
      trader: {
        made: '0.371136417110691125',
        onYourMoney: '371.136417110691125',
      },
      inBitcoin: '1287.19550760617912393',
      steps: [
        {
          step: 'not_followed',
          amount: '-221.148767517646856022',
        },
        {
          step: 'start',
          amount: '14.929061940591726839',
        },
        {
          step: 'small',
          amount: '-0.012570692585683709',
        },
        {
          step: 'limits',
          amount: '0',
        },
        {
          step: 'later',
          amount: '2.284008526062800158',
        },
        {
          step: 'gap',
          amount: '-4.514776241878635755',
        },
        {
          step: 'exchange_fee',
          amount: '-34.497955103893042819',
        },
        {
          step: 'app_fee',
          amount: '-28.002110931137538242',
        },
      ],
      began: '1371.136417110691125',
      paid: {
        exchangeFees: '45.551041',
        appFees: '25.306108',
        funding: '3.361467466552854116',
      },
      orders: {
        sent: 122,
        dollars: '101224.66478514495151065',
        closed: 61,
        closedWithGain: 32,
        tooSmall: 0,
        limited: 0,
      },
      guessed: null,
      worstFall: '0.122788485710818944',
      worstFallAtMost: '0.122809283727491058',
      stoppedAt: null,
      forcedAt: null,
      delays: [
        {
          seconds: 0,
          left: '1097.916223738505832292',
          least: '1097.916223738505832292',
        },
        {
          seconds: 5,
          left: '1099.357844019197548666',
          least: '1019.962037296810442508',
        },
        {
          seconds: 30,
          left: '1104.942182985723139989',
          least: '1019.843089037139596459',
        },
        {
          seconds: 300,
          left: '1127.594960604097348236',
          least: '1015.045783941948598288',
        },
      ],
      starts: [
        {
          from: '2026-10-01T08:00:00.000Z',
          left: '1100.17330709020389545',
          least: '1019.917000931414210727',
        },
        {
          from: '2026-10-08T06:00:00.000Z',
          left: '1117.217375153417345854',
          least: '1045.919638257871814876',
        },
        {
          from: '2026-10-15T04:00:00.000Z',
          left: '1077.084994804643218264',
          least: '1018.654486432467029567',
        },
        {
          from: '2026-10-22T02:00:00.000Z',
          left: '1172.16474317706378558',
          least: '1109.463132962134579032',
        },
        {
          from: '2026-10-29T00:00:00.000Z',
          left: '1177.524177225051948298',
          least: '1125.194638551266378682',
        },
        {
          from: '2026-11-04T22:00:00.000Z',
          left: '1186.063261043688963596',
          least: '1155.441594723095440789',
        },
        {
          from: '2026-11-11T20:00:00.000Z',
          left: '1104.836517581627925613',
          least: '1076.709047396666279883',
        },
        {
          from: '2026-11-18T18:00:00.000Z',
          left: '1085.738375622112315129',
          least: '1061.525421266309148453',
        },
        {
          from: '2026-11-25T16:00:00.000Z',
          left: '1103.203596843620206503',
          least: '1083.213925891830746112',
        },
        {
          from: '2026-12-02T14:00:00.000Z',
          left: '1041.670830346910231812',
          least: '1026.791351873887910912',
        },
        {
          from: '2026-12-09T12:00:00.000Z',
          left: '1036.869250143090459485',
          least: '1025.247195379997496478',
        },
        {
          from: '2026-12-16T10:00:00.000Z',
          left: '1056.048794820333150795',
          least: '1046.62072359655572681',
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
          dollars: '1003.859966432151758649',
          bitcoin: '996.508233951188300851',
        },
        {
          at: '2026-10-05T00:00:00.000Z',
          dollars: '1011.191081328770980925',
          bitcoin: '1011.532170863858976104',
        },
        {
          at: '2026-10-06T00:00:00.000Z',
          dollars: '1015.751664409459013045',
          bitcoin: '1023.376506203933763054',
        },
        {
          at: '2026-10-07T00:00:00.000Z',
          dollars: '1015.466061097134482682',
          bitcoin: '1031.486185141492202233',
        },
        {
          at: '2026-10-08T00:00:00.000Z',
          dollars: '1005.002045288693382824',
          bitcoin: '1058.286529237651048152',
        },
        {
          at: '2026-10-09T00:00:00.000Z',
          dollars: '997.948255816826656078',
          bitcoin: '1063.151228065422823455',
        },
        {
          at: '2026-10-10T00:00:00.000Z',
          dollars: '986.050844015803199307',
          bitcoin: '1076.464362920753796887',
        },
        {
          at: '2026-10-11T00:00:00.000Z',
          dollars: '971.191989632038980818',
          bitcoin: '1095.072369756689134645',
        },
        {
          at: '2026-10-12T00:00:00.000Z',
          dollars: '982.636454831382527199',
          bitcoin: '1081.315088001670763676',
        },
        {
          at: '2026-10-13T00:00:00.000Z',
          dollars: '1001.229314490032275927',
          bitcoin: '1088.705182901462842602',
        },
        {
          at: '2026-10-14T00:00:00.000Z',
          dollars: '1033.729653672419915529',
          bitcoin: '1104.43695688101316121',
        },
        {
          at: '2026-10-15T00:00:00.000Z',
          dollars: '1028.793047217764006379',
          bitcoin: '1122.002332542828181008',
        },
        {
          at: '2026-10-16T00:00:00.000Z',
          dollars: '1021.949092190075978237',
          bitcoin: '1144.102719052569343912',
        },
        {
          at: '2026-10-17T00:00:00.000Z',
          dollars: '1009.571366867984195987',
          bitcoin: '1136.832150169706401391',
        },
        {
          at: '2026-10-18T00:00:00.000Z',
          dollars: '1010.799576767218784675',
          bitcoin: '1141.676502072806445759',
        },
        {
          at: '2026-10-19T00:00:00.000Z',
          dollars: '986.454974824937053987',
          bitcoin: '1155.407231695227784585',
        },
        {
          at: '2026-10-20T00:00:00.000Z',
          dollars: '977.604673031600168538',
          bitcoin: '1135.400726195689065269',
        },
        {
          at: '2026-10-21T00:00:00.000Z',
          dollars: '947.079481345823270447',
          bitcoin: '1153.505558334192241405',
        },
        {
          at: '2026-10-22T00:00:00.000Z',
          dollars: '944.356136319506217303',
          bitcoin: '1130.218386363380610907',
        },
        {
          at: '2026-10-23T00:00:00.000Z',
          dollars: '938.499977730087014435',
          bitcoin: '1138.053210508036669728',
        },
        {
          at: '2026-10-24T00:00:00.000Z',
          dollars: '952.626506890759895841',
          bitcoin: '1104.315840485329119758',
        },
        {
          at: '2026-10-25T00:00:00.000Z',
          dollars: '940.744100464251702886',
          bitcoin: '1091.286810540723313448',
        },
        {
          at: '2026-10-26T00:00:00.000Z',
          dollars: '922.571873228011693174',
          bitcoin: '1096.140883129367480794',
        },
        {
          at: '2026-10-27T00:00:00.000Z',
          dollars: '927.011462515078969011',
          bitcoin: '1098.403630684377577177',
        },
        {
          at: '2026-10-28T00:00:00.000Z',
          dollars: '934.348350690758062651',
          bitcoin: '1095.139081105341161885',
        },
        {
          at: '2026-10-29T00:00:00.000Z',
          dollars: '944.266745553304741753',
          bitcoin: '1103.450740590258378708',
        },
        {
          at: '2026-10-30T00:00:00.000Z',
          dollars: '934.26365338479840709',
          bitcoin: '1119.179824627731284142',
        },
        {
          at: '2026-10-31T00:00:00.000Z',
          dollars: '951.915479819275364306',
          bitcoin: '1121.468498504343844224',
        },
        {
          at: '2026-11-01T00:00:00.000Z',
          dollars: '949.891809581433033387',
          bitcoin: '1120.955740247048936797',
        },
        {
          at: '2026-11-02T00:00:00.000Z',
          dollars: '931.828873599931667674',
          bitcoin: '1150.927638870196321578',
        },
        {
          at: '2026-11-03T00:00:00.000Z',
          dollars: '964.317463972094780413',
          bitcoin: '1154.236047072175921896',
        },
        {
          at: '2026-11-04T00:00:00.000Z',
          dollars: '944.518930878216892745',
          bitcoin: '1152.028751149153322727',
        },
        {
          at: '2026-11-05T00:00:00.000Z',
          dollars: '931.159598051289617487',
          bitcoin: '1178.786254527188287226',
        },
        {
          at: '2026-11-06T00:00:00.000Z',
          dollars: '927.538324901769910491',
          bitcoin: '1184.191379300815834938',
        },
        {
          at: '2026-11-07T00:00:00.000Z',
          dollars: '931.614855301182809737',
          bitcoin: '1173.495720180078373004',
        },
        {
          at: '2026-11-08T00:00:00.000Z',
          dollars: '937.389240186422308812',
          bitcoin: '1165.297061407200153982',
        },
        {
          at: '2026-11-09T00:00:00.000Z',
          dollars: '960.622147114114498085',
          bitcoin: '1165.083046603113087715',
        },
        {
          at: '2026-11-10T00:00:00.000Z',
          dollars: '977.5318720932316399',
          bitcoin: '1160.575153582568644407',
        },
        {
          at: '2026-11-11T00:00:00.000Z',
          dollars: '980.465498775150621858',
          bitcoin: '1166.374597231183848407',
        },
        {
          at: '2026-11-12T00:00:00.000Z',
          dollars: '963.200051694836949198',
          bitcoin: '1141.144308670238638685',
        },
        {
          at: '2026-11-13T00:00:00.000Z',
          dollars: '1002.97595016936230714',
          bitcoin: '1134.952364831238310206',
        },
        {
          at: '2026-11-14T00:00:00.000Z',
          dollars: '993.178607542127696824',
          bitcoin: '1115.699222493736630638',
        },
        {
          at: '2026-11-15T00:00:00.000Z',
          dollars: '989.401566478808742829',
          bitcoin: '1112.92587962630990013',
        },
        {
          at: '2026-11-16T00:00:00.000Z',
          dollars: '995.561618607124260541',
          bitcoin: '1126.074881152967514953',
        },
        {
          at: '2026-11-17T00:00:00.000Z',
          dollars: '1012.135539268453837616',
          bitcoin: '1153.96256298718536228',
        },
        {
          at: '2026-11-18T00:00:00.000Z',
          dollars: '1012.069596335612272433',
          bitcoin: '1160.434035236881402049',
        },
        {
          at: '2026-11-19T00:00:00.000Z',
          dollars: '1022.02183948325885428',
          bitcoin: '1160.689846014068045376',
        },
        {
          at: '2026-11-20T00:00:00.000Z',
          dollars: '1009.86785157079523568',
          bitcoin: '1149.937075381477381769',
        },
        {
          at: '2026-11-21T00:00:00.000Z',
          dollars: '1004.071387599977516416',
          bitcoin: '1149.828304605273519894',
        },
        {
          at: '2026-11-22T00:00:00.000Z',
          dollars: '990.678148727139088138',
          bitcoin: '1165.789208947147431297',
        },
        {
          at: '2026-11-23T00:00:00.000Z',
          dollars: '973.10012665651223719',
          bitcoin: '1161.757528167852008999',
        },
        {
          at: '2026-11-24T00:00:00.000Z',
          dollars: '975.807871012858832197',
          bitcoin: '1155.167419390753254929',
        },
        {
          at: '2026-11-25T00:00:00.000Z',
          dollars: '991.104634405050414785',
          bitcoin: '1144.558755719972861385',
        },
        {
          at: '2026-11-26T00:00:00.000Z',
          dollars: '997.184398410834807027',
          bitcoin: '1158.510213219937522367',
        },
        {
          at: '2026-11-27T00:00:00.000Z',
          dollars: '1005.153097352759475249',
          bitcoin: '1146.01931722245433387',
        },
        {
          at: '2026-11-28T00:00:00.000Z',
          dollars: '999.21525495006353552',
          bitcoin: '1157.398515323898850121',
        },
        {
          at: '2026-11-29T00:00:00.000Z',
          dollars: '991.928634265152278061',
          bitcoin: '1158.33348590842595761',
        },
        {
          at: '2026-11-30T00:00:00.000Z',
          dollars: '1001.621098662828544812',
          bitcoin: '1142.111175062314731706',
        },
        {
          at: '2026-12-01T00:00:00.000Z',
          dollars: '997.471637265719017577',
          bitcoin: '1151.757309242529155515',
        },
        {
          at: '2026-12-02T00:00:00.000Z',
          dollars: '1011.8880680084938793',
          bitcoin: '1169.780604786579461317',
        },
        {
          at: '2026-12-03T00:00:00.000Z',
          dollars: '1048.382930834432237001',
          bitcoin: '1177.502765504695879451',
        },
        {
          at: '2026-12-04T00:00:00.000Z',
          dollars: '1054.354505123639002678',
          bitcoin: '1182.857801498848854954',
        },
        {
          at: '2026-12-05T00:00:00.000Z',
          dollars: '1048.842332094598920439',
          bitcoin: '1174.171746834017116588',
        },
        {
          at: '2026-12-06T00:00:00.000Z',
          dollars: '1062.408996975074413913',
          bitcoin: '1198.281440673933220096',
        },
        {
          at: '2026-12-07T00:00:00.000Z',
          dollars: '1052.994036996326500637',
          bitcoin: '1209.32538770351852867',
        },
        {
          at: '2026-12-08T00:00:00.000Z',
          dollars: '1055.638693071178056043',
          bitcoin: '1208.098724183223769312',
        },
        {
          at: '2026-12-09T00:00:00.000Z',
          dollars: '1063.053302041111255461',
          bitcoin: '1220.830331649994108915',
        },
        {
          at: '2026-12-10T00:00:00.000Z',
          dollars: '1058.659336654772225453',
          bitcoin: '1205.967360313774615226',
        },
        {
          at: '2026-12-11T00:00:00.000Z',
          dollars: '1057.032385906738590368',
          bitcoin: '1204.408019721902934361',
        },
        {
          at: '2026-12-12T00:00:00.000Z',
          dollars: '1060.653182473247474337',
          bitcoin: '1207.159524557100983591',
        },
        {
          at: '2026-12-13T00:00:00.000Z',
          dollars: '1034.375627412059036873',
          bitcoin: '1209.91634973399108284',
        },
        {
          at: '2026-12-14T00:00:00.000Z',
          dollars: '1022.796024475003487338',
          bitcoin: '1223.490499228971989705',
        },
        {
          at: '2026-12-15T00:00:00.000Z',
          dollars: '1020.494885908533068914',
          bitcoin: '1206.211252386316467784',
        },
        {
          at: '2026-12-16T00:00:00.000Z',
          dollars: '1035.624057769263980067',
          bitcoin: '1227.776148701423851312',
        },
        {
          at: '2026-12-17T00:00:00.000Z',
          dollars: '1046.697897765389496682',
          bitcoin: '1211.530834611906890857',
        },
        {
          at: '2026-12-18T00:00:00.000Z',
          dollars: '1048.818475273594167721',
          bitcoin: '1227.517278727001197176',
        },
        {
          at: '2026-12-19T00:00:00.000Z',
          dollars: '1063.31905178544714088',
          bitcoin: '1235.566857895530954949',
        },
        {
          at: '2026-12-20T00:00:00.000Z',
          dollars: '1084.682467063940471397',
          bitcoin: '1272.542376205653410166',
        },
        {
          at: '2026-12-21T00:00:00.000Z',
          dollars: '1081.986913586536206014',
          bitcoin: '1291.509442659391322508',
        },
        {
          at: '2026-12-22T00:00:00.000Z',
          dollars: '1071.515859404510618881',
          bitcoin: '1289.553641905858204203',
        },
        {
          at: '2026-12-23T00:00:00.000Z',
          dollars: '1074.282577030832535901',
          bitcoin: '1292.273457936717247132',
        },
        {
          at: '2026-12-24T00:00:00.000Z',
          dollars: '1079.473994661244972863',
          bitcoin: '1297.352905519011873127',
        },
        {
          at: '2026-12-25T00:00:00.000Z',
          dollars: '1086.230975728913790976',
          bitcoin: '1305.08293438285556491',
        },
        {
          at: '2026-12-26T00:00:00.000Z',
          dollars: '1100.687089240150947217',
          bitcoin: '1301.841167515148335899',
        },
        {
          at: '2026-12-27T00:00:00.000Z',
          dollars: '1100.882945905938473997',
          bitcoin: '1300.113197803196917923',
        },
        {
          at: '2026-12-28T00:00:00.000Z',
          dollars: '1094.816924235250559758',
          bitcoin: '1283.469839905928427352',
        },
        {
          at: '2026-12-29T00:00:00.000Z',
          dollars: '1098.402945395443798287',
          bitcoin: '1299.83793477261419983',
        },
        {
          at: '2026-12-30T00:00:00.000Z',
          dollars: '1114.432733414800317884',
          bitcoin: '1286.265063846852738016',
        },
        {
          at: '2026-12-30T08:00:00.000Z',
          dollars: '1100.17330709020389545',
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
            'What holding cost is what they paid or got for the same hour, by your size. Where that isn’t told, the exchange’s public rate of that hour counts.',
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
            'Once too little money is left behind your positions, the exchange closes all of them, by its rules of today. All your money there stands behind each of them.',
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
            '2 trades on 1 market are left out, because nobody can follow them here or because they are too small to change the answer: 1.6% of all they traded.',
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
            'How deep you were down between two looks. We look every hour, after every order and after every payment. With every price in between at its worst at once it was 12.3%.',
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
    soFar: null,
    why: null,
    answer: {
      from: '2026-10-01T08:00:00.000Z',
      until: '2026-12-30T08:00:00.000Z',
      verdict: 'less',
      cannot: null,
      unsure: [],
      says: [
        'Following them with $1,000 for 90 days would have left you $824.70 after costs, and between $629.68 and $985.79 by the worst and the best price each of your orders can have got.',
        'They themselves made 16%, which is $160.65 on your money.',
        'The same money in Bitcoin, bought once and left alone, would have become $1,287.19.',
        'What took the most on the way to you: the exchange’s fee, $149.95.',
        'Begun on 12 different days of that time, none would surely have left you with more than you had.',
        'On the way you would have been down 17.6% from the highest point.',
      ],
      money: '1000',
      left: '824.705798267510793556',
      between: {
        least: '629.68358677019485501',
        most: '985.795701327242827137',
      },
      trader: {
        made: '0.160651120630822627',
        onYourMoney: '160.651120630822627',
      },
      inBitcoin: '1287.19550760617912393',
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
      forcedAt: null,
      delays: [
        {
          seconds: 0,
          left: '827.804179426078192303',
          least: '827.804179426078192303',
        },
        {
          seconds: 5,
          left: '825.818699335894856125',
          least: '629.847503192618948963',
        },
        {
          seconds: 30,
          left: '819.743617822158689798',
          least: '629.451502398691429027',
        },
        {
          seconds: 300,
          left: '787.972381784255126962',
          least: '618.413878937647098927',
        },
      ],
      starts: [
        {
          from: '2026-10-01T08:00:00.000Z',
          left: '824.705798267510793556',
          least: '629.68358677019485501',
        },
        {
          from: '2026-10-08T06:00:00.000Z',
          left: '850.75404788339738305',
          least: '665.673789811239405501',
        },
        {
          from: '2026-10-15T04:00:00.000Z',
          left: '854.389586135318116574',
          least: '693.294503529362056157',
        },
        {
          from: '2026-10-22T02:00:00.000Z',
          left: '870.80946375996634323',
          least: '723.145661537135360961',
        },
        {
          from: '2026-10-29T00:00:00.000Z',
          left: '883.468998465291401788',
          least: '755.807840940497262073',
        },
        {
          from: '2026-11-04T22:00:00.000Z',
          left: '897.48773283535477031',
          least: '792.39047094149835949',
        },
        {
          from: '2026-11-11T20:00:00.000Z',
          left: '916.780345721467458559',
          least: '829.08260079078036591',
        },
        {
          from: '2026-11-18T18:00:00.000Z',
          left: '920.38748318292932661',
          least: '847.369353590856450866',
        },
        {
          from: '2026-11-25T16:00:00.000Z',
          left: '944.614303939073207916',
          least: '883.386738470583899708',
        },
        {
          from: '2026-12-02T14:00:00.000Z',
          left: '959.010795964554003987',
          least: '910.959957908863947751',
        },
        {
          from: '2026-12-09T12:00:00.000Z',
          left: '971.323904744171252628',
          least: '937.152676441128753233',
        },
        {
          from: '2026-12-16T10:00:00.000Z',
          left: '991.171039573782417934',
          least: '968.607017713139765432',
        },
      ],
      enough: '20',
      worth: [
        {
          at: '2026-10-02T00:00:00.000Z',
          dollars: '998.686271959667926898',
          bitcoin: '999.247433749649211226',
        },
        {
          at: '2026-10-03T00:00:00.000Z',
          dollars: '991.809220022396746585',
          bitcoin: '1002.141213305892136044',
        },
        {
          at: '2026-10-04T00:00:00.000Z',
          dollars: '984.838712698281315812',
          bitcoin: '996.508233951188300851',
        },
        {
          at: '2026-10-05T00:00:00.000Z',
          dollars: '982.777218008525692971',
          bitcoin: '1011.532170863858976104',
        },
        {
          at: '2026-10-06T00:00:00.000Z',
          dollars: '976.944071434504533549',
          bitcoin: '1023.376506203933763054',
        },
        {
          at: '2026-10-07T00:00:00.000Z',
          dollars: '975.160801150580525488',
          bitcoin: '1031.486185141492202233',
        },
        {
          at: '2026-10-08T00:00:00.000Z',
          dollars: '970.525231237283727975',
          bitcoin: '1058.286529237651048152',
        },
        {
          at: '2026-10-09T00:00:00.000Z',
          dollars: '967.364539577258191282',
          bitcoin: '1063.151228065422823455',
        },
        {
          at: '2026-10-10T00:00:00.000Z',
          dollars: '966.644696502891139991',
          bitcoin: '1076.464362920753796887',
        },
        {
          at: '2026-10-11T00:00:00.000Z',
          dollars: '967.504000035411545117',
          bitcoin: '1095.072369756689134645',
        },
        {
          at: '2026-10-12T00:00:00.000Z',
          dollars: '965.647346671203707092',
          bitcoin: '1081.315088001670763676',
        },
        {
          at: '2026-10-13T00:00:00.000Z',
          dollars: '964.305345226198696065',
          bitcoin: '1088.705182901462842602',
        },
        {
          at: '2026-10-14T00:00:00.000Z',
          dollars: '962.094893936093232033',
          bitcoin: '1104.43695688101316121',
        },
        {
          at: '2026-10-15T00:00:00.000Z',
          dollars: '965.24623935323544831',
          bitcoin: '1122.002332542828181008',
        },
        {
          at: '2026-10-16T00:00:00.000Z',
          dollars: '964.759528271025536267',
          bitcoin: '1144.102719052569343912',
        },
        {
          at: '2026-10-17T00:00:00.000Z',
          dollars: '963.832306934002809362',
          bitcoin: '1136.832150169706401391',
        },
        {
          at: '2026-10-18T00:00:00.000Z',
          dollars: '959.432669783904128811',
          bitcoin: '1141.676502072806445759',
        },
        {
          at: '2026-10-19T00:00:00.000Z',
          dollars: '958.549557949951149827',
          bitcoin: '1155.407231695227784585',
        },
        {
          at: '2026-10-20T00:00:00.000Z',
          dollars: '955.561347178951715933',
          bitcoin: '1135.400726195689065269',
        },
        {
          at: '2026-10-21T00:00:00.000Z',
          dollars: '947.751460516234330114',
          bitcoin: '1153.505558334192241405',
        },
        {
          at: '2026-10-22T00:00:00.000Z',
          dollars: '948.657498318839609122',
          bitcoin: '1130.218386363380610907',
        },
        {
          at: '2026-10-23T00:00:00.000Z',
          dollars: '944.619318910759100051',
          bitcoin: '1138.053210508036669728',
        },
        {
          at: '2026-10-24T00:00:00.000Z',
          dollars: '942.723661704917209704',
          bitcoin: '1104.315840485329119758',
        },
        {
          at: '2026-10-25T00:00:00.000Z',
          dollars: '941.067041877769743837',
          bitcoin: '1091.286810540723313448',
        },
        {
          at: '2026-10-26T00:00:00.000Z',
          dollars: '937.849798115424706899',
          bitcoin: '1096.140883129367480794',
        },
        {
          at: '2026-10-27T00:00:00.000Z',
          dollars: '934.02964800251676045',
          bitcoin: '1098.403630684377577177',
        },
        {
          at: '2026-10-28T00:00:00.000Z',
          dollars: '935.285379131217023732',
          bitcoin: '1095.139081105341161885',
        },
        {
          at: '2026-10-29T00:00:00.000Z',
          dollars: '933.495855965282931143',
          bitcoin: '1103.450740590258378708',
        },
        {
          at: '2026-10-30T00:00:00.000Z',
          dollars: '924.602906905125847556',
          bitcoin: '1119.179824627731284142',
        },
        {
          at: '2026-10-31T00:00:00.000Z',
          dollars: '921.170746918734759814',
          bitcoin: '1121.468498504343844224',
        },
        {
          at: '2026-11-01T00:00:00.000Z',
          dollars: '922.317537202902358704',
          bitcoin: '1120.955740247048936797',
        },
        {
          at: '2026-11-02T00:00:00.000Z',
          dollars: '922.833288677722868549',
          bitcoin: '1150.927638870196321578',
        },
        {
          at: '2026-11-03T00:00:00.000Z',
          dollars: '919.68941645443676291',
          bitcoin: '1154.236047072175921896',
        },
        {
          at: '2026-11-04T00:00:00.000Z',
          dollars: '919.051449760280477737',
          bitcoin: '1152.028751149153322727',
        },
        {
          at: '2026-11-05T00:00:00.000Z',
          dollars: '918.911766290748970576',
          bitcoin: '1178.786254527188287226',
        },
        {
          at: '2026-11-06T00:00:00.000Z',
          dollars: '916.848668613121561641',
          bitcoin: '1184.191379300815834938',
        },
        {
          at: '2026-11-07T00:00:00.000Z',
          dollars: '914.318426971590959329',
          bitcoin: '1173.495720180078373004',
        },
        {
          at: '2026-11-08T00:00:00.000Z',
          dollars: '914.690761780088395693',
          bitcoin: '1165.297061407200153982',
        },
        {
          at: '2026-11-09T00:00:00.000Z',
          dollars: '912.049597533996469124',
          bitcoin: '1165.083046603113087715',
        },
        {
          at: '2026-11-10T00:00:00.000Z',
          dollars: '907.42262236623724144',
          bitcoin: '1160.575153582568644407',
        },
        {
          at: '2026-11-11T00:00:00.000Z',
          dollars: '903.438269353775758447',
          bitcoin: '1166.374597231183848407',
        },
        {
          at: '2026-11-12T00:00:00.000Z',
          dollars: '899.177374078113467628',
          bitcoin: '1141.144308670238638685',
        },
        {
          at: '2026-11-13T00:00:00.000Z',
          dollars: '900.6133085653984559',
          bitcoin: '1134.952364831238310206',
        },
        {
          at: '2026-11-14T00:00:00.000Z',
          dollars: '902.993971740826959573',
          bitcoin: '1115.699222493736630638',
        },
        {
          at: '2026-11-15T00:00:00.000Z',
          dollars: '902.694370894429035075',
          bitcoin: '1112.92587962630990013',
        },
        {
          at: '2026-11-16T00:00:00.000Z',
          dollars: '902.87971005064570621',
          bitcoin: '1126.074881152967514953',
        },
        {
          at: '2026-11-17T00:00:00.000Z',
          dollars: '899.393987366153168126',
          bitcoin: '1153.96256298718536228',
        },
        {
          at: '2026-11-18T00:00:00.000Z',
          dollars: '898.46441718681701264',
          bitcoin: '1160.434035236881402049',
        },
        {
          at: '2026-11-19T00:00:00.000Z',
          dollars: '895.031195989774819524',
          bitcoin: '1160.689846014068045376',
        },
        {
          at: '2026-11-20T00:00:00.000Z',
          dollars: '891.383421727538457385',
          bitcoin: '1149.937075381477381769',
        },
        {
          at: '2026-11-21T00:00:00.000Z',
          dollars: '888.507335806494517656',
          bitcoin: '1149.828304605273519894',
        },
        {
          at: '2026-11-22T00:00:00.000Z',
          dollars: '884.93688356126361691',
          bitcoin: '1165.789208947147431297',
        },
        {
          at: '2026-11-23T00:00:00.000Z',
          dollars: '883.869177543368689737',
          bitcoin: '1161.757528167852008999',
        },
        {
          at: '2026-11-24T00:00:00.000Z',
          dollars: '880.242753456135498604',
          bitcoin: '1155.167419390753254929',
        },
        {
          at: '2026-11-25T00:00:00.000Z',
          dollars: '875.424302594830099002',
          bitcoin: '1144.558755719972861385',
        },
        {
          at: '2026-11-26T00:00:00.000Z',
          dollars: '872.417110651113663894',
          bitcoin: '1158.510213219937522367',
        },
        {
          at: '2026-11-27T00:00:00.000Z',
          dollars: '870.679508887577687045',
          bitcoin: '1146.01931722245433387',
        },
        {
          at: '2026-11-28T00:00:00.000Z',
          dollars: '870.025953510051184817',
          bitcoin: '1157.398515323898850121',
        },
        {
          at: '2026-11-29T00:00:00.000Z',
          dollars: '867.452748086484828474',
          bitcoin: '1158.33348590842595761',
        },
        {
          at: '2026-11-30T00:00:00.000Z',
          dollars: '866.53097963917401378',
          bitcoin: '1142.111175062314731706',
        },
        {
          at: '2026-12-01T00:00:00.000Z',
          dollars: '864.827714499778996645',
          bitcoin: '1151.757309242529155515',
        },
        {
          at: '2026-12-02T00:00:00.000Z',
          dollars: '862.449043913809463292',
          bitcoin: '1169.780604786579461317',
        },
        {
          at: '2026-12-03T00:00:00.000Z',
          dollars: '859.746854888117499301',
          bitcoin: '1177.502765504695879451',
        },
        {
          at: '2026-12-04T00:00:00.000Z',
          dollars: '856.859998298017187021',
          bitcoin: '1182.857801498848854954',
        },
        {
          at: '2026-12-05T00:00:00.000Z',
          dollars: '853.11267894284791256',
          bitcoin: '1174.171746834017116588',
        },
        {
          at: '2026-12-06T00:00:00.000Z',
          dollars: '854.24140708987155135',
          bitcoin: '1198.281440673933220096',
        },
        {
          at: '2026-12-07T00:00:00.000Z',
          dollars: '852.603698103568833661',
          bitcoin: '1209.32538770351852867',
        },
        {
          at: '2026-12-08T00:00:00.000Z',
          dollars: '849.097391097962624458',
          bitcoin: '1208.098724183223769312',
        },
        {
          at: '2026-12-09T00:00:00.000Z',
          dollars: '848.40849913361222188',
          bitcoin: '1220.830331649994108915',
        },
        {
          at: '2026-12-10T00:00:00.000Z',
          dollars: '847.995632949670688763',
          bitcoin: '1205.967360313774615226',
        },
        {
          at: '2026-12-11T00:00:00.000Z',
          dollars: '848.946451279856707491',
          bitcoin: '1204.408019721902934361',
        },
        {
          at: '2026-12-12T00:00:00.000Z',
          dollars: '846.628362844795081133',
          bitcoin: '1207.159524557100983591',
        },
        {
          at: '2026-12-13T00:00:00.000Z',
          dollars: '844.196611386521269029',
          bitcoin: '1209.91634973399108284',
        },
        {
          at: '2026-12-14T00:00:00.000Z',
          dollars: '839.878067524083180125',
          bitcoin: '1223.490499228971989705',
        },
        {
          at: '2026-12-15T00:00:00.000Z',
          dollars: '837.027072801200042928',
          bitcoin: '1206.211252386316467784',
        },
        {
          at: '2026-12-16T00:00:00.000Z',
          dollars: '832.449577211681386713',
          bitcoin: '1227.776148701423851312',
        },
        {
          at: '2026-12-17T00:00:00.000Z',
          dollars: '832.213489468527049364',
          bitcoin: '1211.530834611906890857',
        },
        {
          at: '2026-12-18T00:00:00.000Z',
          dollars: '833.158840899748882615',
          bitcoin: '1227.517278727001197176',
        },
        {
          at: '2026-12-19T00:00:00.000Z',
          dollars: '831.933024522781905502',
          bitcoin: '1235.566857895530954949',
        },
        {
          at: '2026-12-20T00:00:00.000Z',
          dollars: '830.477901253301254978',
          bitcoin: '1272.542376205653410166',
        },
        {
          at: '2026-12-21T00:00:00.000Z',
          dollars: '830.641996029519596687',
          bitcoin: '1291.509442659391322508',
        },
        {
          at: '2026-12-22T00:00:00.000Z',
          dollars: '831.912604299522718315',
          bitcoin: '1289.553641905858204203',
        },
        {
          at: '2026-12-23T00:00:00.000Z',
          dollars: '829.831052994233155753',
          bitcoin: '1292.273457936717247132',
        },
        {
          at: '2026-12-24T00:00:00.000Z',
          dollars: '829.702213897191067509',
          bitcoin: '1297.352905519011873127',
        },
        {
          at: '2026-12-25T00:00:00.000Z',
          dollars: '829.892770428110505066',
          bitcoin: '1305.08293438285556491',
        },
        {
          at: '2026-12-26T00:00:00.000Z',
          dollars: '831.388396646151670781',
          bitcoin: '1301.841167515148335899',
        },
        {
          at: '2026-12-27T00:00:00.000Z',
          dollars: '831.156439176737797534',
          bitcoin: '1300.113197803196917923',
        },
        {
          at: '2026-12-28T00:00:00.000Z',
          dollars: '828.822467030716249799',
          bitcoin: '1283.469839905928427352',
        },
        {
          at: '2026-12-29T00:00:00.000Z',
          dollars: '826.563330980754008817',
          bitcoin: '1299.83793477261419983',
        },
        {
          at: '2026-12-30T00:00:00.000Z',
          dollars: '825.191795202177855795',
          bitcoin: '1286.265063846852738016',
        },
        {
          at: '2026-12-30T08:00:00.000Z',
          dollars: '824.705798267510793556',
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
            'What holding cost is what they paid or got for the same hour, by your size. Where that isn’t told, the exchange’s public rate of that hour counts.',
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
            'Once too little money is left behind your positions, the exchange closes all of them, by its rules of today. All your money there stands behind each of them.',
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
        made: '0.00119901769649137',
        onYourMoney: '1.19901769649137',
      },
    },
    why: null,
    answer: {
      from: '2026-12-25T08:00:00.000Z',
      until: '2026-12-30T08:00:00.000Z',
      verdict: 'cannot',
      cannot: 'too_little_known',
      unsure: [],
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
  },
};
