SET LOCAL search_path TO strategy_lab;

-- When trading began, for all 177 coins the exchange listed on 30 December 2026: the hour of the first funding rate it gives out, in hours
-- since 1970. It never changes, so no idea on one of them ever waits for that question. Of a coin listed later the lab asks it once.
INSERT INTO coins_began (network, coin, first_ms)
SELECT 'mainnet', coin, hour * 3600000::bigint FROM (VALUES
  ('APE', 467736), ('ARB', 467736), ('ATOM', 467736), ('AVAX', 467736), ('BNB', 467736), ('BTC', 467736), ('DOGE', 467736),
  ('DYDX', 467736), ('ETH', 467736), ('INJ', 467736), ('LTC', 467736), ('OP', 467736), ('SOL', 467736), ('SUI', 467736),
  ('kPEPE', 467736), ('CRV', 467824), ('LDO', 467832), ('LINK', 467888), ('STX', 467888), ('CFX', 468048), ('GMX', 468048),
  ('SNX', 468048), ('XRP', 468624), ('APT', 468915), ('BCH', 468915), ('AAVE', 469344), ('COMP', 469344), ('WLD', 469502),
  ('TRX', 469816), ('YGG', 469816), ('UNI', 469943), ('kSHIB', 469943), ('SEI', 470029), ('RUNE', 470030), ('ZRO', 470571),
  ('DOT', 470700), ('BANANA', 470772), ('TRB', 470811), ('BIGTIME', 471402), ('KAS', 471426), ('BLUR', 471570), ('TIA', 471599),
  ('BSV', 471604), ('ADA', 471654), ('GAS', 471711), ('MINA', 471711), ('POLYX', 471711), ('FET', 471760), ('PENDLE', 471760),
  ('NEAR', 471905), ('MEME', 471951), ('ORDI', 472049), ('NEO', 472095), ('ZEN', 472095), ('FIL', 472204), ('PYTH', 472223),
  ('IMX', 472288), ('SUSHI', 472288), ('kBONK', 472344), ('GMT', 472506), ('SUPER', 472506), ('JUP', 472657), ('GALA', 472724),
  ('RSR', 472724), ('kLUNC', 472724), ('JTO', 472769), ('ACE', 473030), ('WIF', 473128), ('CAKE', 473319), ('PEOPLE', 473417),
  ('ENS', 473463), ('ETC', 473617), ('XAI', 473706), ('MANTA', 473782), ('UMA', 473788), ('ONDO', 473823), ('ALT', 473943),
  ('ZETA', 474121), ('DYM', 474234), ('W', 474258), ('STRK', 474423), ('TAO', 474542), ('AR', 474749), ('kFLOKI', 475056),
  ('BOME', 475146), ('ETHFI', 475273), ('ENA', 475574), ('MNT', 475634), ('TNSR', 475726), ('SAGA', 476023), ('MERL', 476079),
  ('HBAR', 476094), ('POPCAT', 476192), ('EIGEN', 476236), ('REZ', 476245), ('NOT', 476644), ('TURBO', 476992), ('BRETT', 477253),
  ('IO', 477267), ('ZK', 477276), ('RENDER', 478451), ('POL', 479599), ('CELO', 479790), ('HMSTR', 479837), ('GOAT', 480469),
  ('kNEIRO', 480469), ('MOODENG', 480514), ('GRASS', 480591), ('PURR', 480754), ('XLM', 481203), ('ALGO', 481477), ('IOTA', 481477),
  ('SAND', 481477), ('HYPE', 481498), ('ME', 481623), ('MOVE', 481637), ('VIRTUAL', 481757), ('PENGU', 481791), ('USUAL', 481817),
  ('FARTCOIN', 481860), ('AIXBT', 482141), ('BIO', 482198), ('GRIFFAIN', 482286), ('SPX', 482286), ('S', 482528), ('MORPHO', 482529),
  ('TRUMP', 482550), ('MELANIA', 482593), ('ANIME', 482632), ('VVV', 482785), ('BERA', 483014), ('LAYER', 483136), ('KAITO', 483350),
  ('NIL', 484118), ('PAXG', 484432), ('BABY', 484563), ('WCT', 484647), ('HYPER', 484816), ('ZORA', 484839), ('INIT', 484860),
  ('NXPC', 485361), ('SOPH', 485679), ('RESOLV', 485991), ('SYRUP', 486366), ('PUMP', 486700), ('PROVE', 487348), ('XPL', 487738),
  ('WLFI', 487763), ('LINEA', 487978), ('SKY', 488358), ('ASTER', 488411), ('AVNT', 488456), ('STBL', 488476), ('0G', 488483),
  ('HEMI', 488528), ('2Z', 488726), ('ZEC', 488726), ('MON', 488861), ('MET', 488915), ('MEGA', 489208), ('CC', 489421), ('ICP', 489604),
  ('AERO', 489679), ('STABLE', 490334), ('FOGO', 490395), ('LIT', 490672), ('XMR', 491241), ('AXS', 491308), ('DASH', 491308),
  ('SKR', 491403), ('AZTEC', 491913), ('CHIP', 493563), ('GRAM', 495274), ('CASHCAT', 495485), ('PONS', 496708), ('USELESS', 496913),
  ('XTEN', 498079)
) AS began (coin, hour)
ON CONFLICT DO NOTHING;
