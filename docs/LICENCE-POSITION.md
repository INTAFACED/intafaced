# Licence position — what must be resolved before launch

> **Not current rules (2026-10-17).** This file stays only because tooling reads its path. Current rules: [`AGENTS.md`](../AGENTS.md). Where this file disagrees with AGENTS.md or the code, AGENTS.md and the code win.

**Status:** engineering record, 2026-07-29, against commit `4311cff`. **Companion:** [`NOTICE`](../NOTICE) at the repository root holds the evidence (counts, per-artefact licences, `NOTICE` §10 index of the 23 UNDETERMINED entries, §11 working-tree divergences pinned by `tooling/ci/notice-pin.mjs`). This file is the decisions.
**Tip freshness (2026-08-15, D26-P3-04):** still that compile; not a new legal opinion. The 2017 Charting Library copy is gone from the working tree (Path A, #106); history may still hold it. Undetermined jars, Geetest and other §10 rows are unchanged asks for counsel; agents do not close them.

> **This is not legal advice.** It is an engineering audit of what is in the tree and what each artefact says about itself. Nothing here clears anything. Several items need a lawyer; this file exists so the lawyer is asked the right questions.

Method: every licence was read from the artefact itself (embedded POM, banner, font metadata) or from the published POM of the exact resolved version on `repo1.maven.org`; never inferred from reputation. Unreadable means UNDETERMINED.

## Priority 1 — Genuine blockers. Launch is not lawful until these are resolved.

### 1.1 · TradingView Charting Library is proprietary and we have no licence

**DECISION 2026-07-29 — Path A.** Charting Library purged from the product shell; chart rewired to lightweight-charts (Apache-2.0). Optional history rewrite: `tooling/scripts/purge-charting-library-history.sh`.

- Was at `vendor/upstream-exchange/05_Web_Front/src/assets/js/charting_library/` (85 files, version `1.11 (internal id fe319232 @ 2017-11-14)`): no licence, NOTICE, EULA or header. Licensed software, not sublicensable; the upstream Apache-2.0 root licence cannot convey it.
- Security finding: the vendored front end fetched `library.<hash>.js`, `vendors.<hash>.js`, `spin.min.js` at runtime from the upstream operator's Alibaba Cloud OSS bucket (hard-coded in `static/bundles/library.52f448f933885e5e0fed.js` and `static/tv-chart.*.html`). Cut that fetch regardless of any legal outcome.
- If a chart library is wanted beyond lightweight-charts: INTAFACED itself must apply at <https://www.tradingview.com/advanced-charts/> and read the agreement presented. Timing unknown; it gates launch.
- Who acts: Denon decides; Nitro or Denon submits the application; engineering cuts the fetch.

### 1.1a · Owner 2026-08-31 — Advanced Charts is the intended host (approval pending)

**Owner (Nitro, 2026-08-31):** the product chart is **TradingView Advanced Charts**, not a permanent Lightweight Charts substitute and not a third-party drawing pack. Path A (LWC on tip, 2017 library purged) stays as **interim + hygiene**, not the end state. Status: waiting on TradingView access/approval.

- **Advanced Charts:** proprietary client library; stated free **if** TV attribution stays visible **and** the environment is public (not private / not behind a paywall); access is a TradingView GitHub invite; **not redistributable**, must not land in a public git repo. Intended desk chart; SOCKET until access plus counsel read of the actual agreement.
- **Trading Platform:** paid; adds multi-chart (up to 8), trade-from-chart, Broker API. **Not chosen.** M07-R01/R02 multi-chart or chart-ticket need it: do not silently upgrade; name the hole if still required.
- **Lightweight Charts:** Apache-2.0; was the interim host (no `package.json` on main declares it, 2026-12-11).
- **TradingView widgets (iframe):** never (their data, not ours).
- **2017 Charting Library copy:** never restore; apply for a current grant.
- Unsupported even after approval: Pine Script, Alerts, Bar Replay, TV market data, Strategy Tester. M07 "alerts" and "replay" stay refuse-or-our-own-capture; no badge fakes.
- Until approval: do not clone the private repo, npm a pirate copy, or commit library files to `intafaced`. After approval: private install path, our OHLCV/WS datafeed, N4 theme via official theming, attribution visible, Vue host inside Bazaar (no second SPA).
- **Counsel question:** does login-gated `/exchange` fail the "public / not behind a paywall" free-use test? Class X, not an agent close.

### 1.2–1.3, 2.1–2.3, 3.2–3.4 · The vendored Java and web tree: history only

On 2026-12-11 main tracks no file under `vendor/`, no `.jar` and no Maven POM, and the root `docker-compose.yml` declares no MySQL, MongoDB or Elasticsearch image (`git ls-files`). These items now live only in git history (the purge script above covers the charting library alone). If that history is ever shared or published, counsel still answers:

- **Unlicensed jars (UNDETERMINED):** `com.cdeer:apns-http2-core:1.3`; `com.aqmd:aqmd-netty`, `-api`, `-core:2.0.1` (`Implementation-Vendor: www.aqmd.com`); `com.sparkframework:spark-core:2.6.0`; `com.spark.bc:bitcoin-rpc:1.2.0` (POM name `hot-wallet`, on all 14 wallet RPC modules' classpath, so it touched key material). **Counsel question:** who owns each, and is any grant held?
- **MySQL Connector/J 8.0.11 (GPLv2):** swapped to MariaDB Connector/J 2.7.12 (LGPL-2.1) on 2026-07-29; restoring it means buying Oracle's commercial licence (Nitro, a purchase).
- **Geetest:** `05_Web_Front/src/assets/js/gt.js` (v0.4.6, no grant), `00_framework/ucenter-api/src/main/java/com/upstream/job-module/system/GeetestLib.java` (header stripped), and the TCaptcha script in `05_Web_Front/index.html`. **Counsel question:** exposure from redistributing a vendor SDK with its attribution removed, and whether the upstream Apache-2.0 root LICENSE can be trusted for the rest of that tree.
- **Actions recorded 2026-07-29 (Denon):** replace or remove the jars (`bitcoin-rpc` first; same as `docs/adr/2026-07-28-vendored-exchange-integration.md` §4); remove Geetest and TCaptcha for our own identity stack; replace the four fonts, never research them (`packages/ui` owns iconography); swap `jxl` for Apache POI; record logback's EPL-1.0 election in `NOTICE`. Removing the tree carried out the removals; the `NOTICE` election note is unchecked here.
- **Fonts and icons** (Font Awesome inside the charting library, Ionicons, `iconfont.*`, `mui.ttf`): no terms in the files; one `iconfont` glyph is a third-party messaging brand's mark.
- **`jxl:2.6.10` (LGPL), `logback:1.1.11` (EPL-1.0 or LGPL: elect EPL-1.0), `mysql:8.0` and `mongo` server images (posture never verified at the pinned tag: state it deliberately if either returns), Elasticsearch transport 5.3.3 (Apache-2.0; SSPL past 7.10), `protobuf-java` (BSD-3-Clause).**

## Priority 2 — Must be answered before launch, but not on the critical path

### 2.4 · `@img/sharp-win32-x64` — the only non-permissive Node package

`@img/sharp-win32-x64@0.34.5` is `Apache-2.0 AND LGPL-3.0-or-later` (bundled `libvips`), an optional dependency of Next.js image optimisation; other platforms resolve the matching variant. LGPL does not reach our source but binds a distributed binary (relinking, library source offer). No GPL, AGPL or SSPL in the resolved Node tree.
**Action (Denon):** add a CI licence gate failing on GPL/AGPL/SSPL in the Node tree; decide whether Next.js image optimisation is used at all, else drop the dependency.

## Priority 3 — Record the position; no work needed unless something changes

- **3.1 Grafana (`11.4.0`) and Tempo (`2.6.1`) are AGPL-3.0** (root `docker-compose.yml`, local-dev observability). Unmodified and not shipped, so outside AGPL §13. Re-open if either image is patched or a Grafana instance is exposed to customers.

## Brand-scan

`docs/LICENCE-POSITION.md` is allowlisted in `tooling/ci/brand-scan.mjs` so it can name exact vendor paths and Maven groupIds; remove the entry once the vendor directory and Java package root are renamed. The root `NOTICE` has no extension, so it is outside the scan's `EXTENSIONS` set and is allowlisted anyway so widening that set cannot break CI. Same rationale as `docs/adr/`; neither file ships to users.
