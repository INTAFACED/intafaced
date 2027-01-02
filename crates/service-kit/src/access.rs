use std::collections::BTreeMap;

use crate::edge::Principal;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Refused {
    pub message: String,
    pub code: String,
}

const IMPLIED: [(&str, &str); 3] = [
    ("admin:treasury", "admin:read"),
    ("admin:treasury", "ledger:ops"),
    ("admin:compliance", "admin:read"),
];

const INTERACTIVE_ONLY_SCOPES: [&str; 12] = [
    "trade:withdraw",
    "admin:treasury",
    "bank:card",
    "pay:onboard",
    "admin:read",
    "admin:write",
    "admin:compliance",
    "support:ops",
    "support:lookup",
    "market:ops",
    "campaigns:ops",
    "ledger:ops",
];

const PERSON_ONLY_SCOPES: [&str; 1] = ["agents:execute"];

const SESSION_MFA_SCOPES: [&str; 5] = [
    "trade:withdraw",
    "admin:treasury",
    "ledger:ops",
    "bank:card",
    "pay:onboard",
];

pub fn has_scope(granted: &[String], scope: &str) -> bool {
    granted
        .iter()
        .any(|s| s == scope || IMPLIED.iter().any(|(from, to)| s == from && *to == scope))
}

pub fn require_scope(p: &Principal, scope: &str) -> Result<(), Refused> {
    if !has_scope(&p.scopes, scope) {
        return Err(Refused {
            message: format!("Scope \"{scope}\" is required"),
            code: "scope.denied".to_owned(),
        });
    }
    let key_forbidden =
        INTERACTIVE_ONLY_SCOPES.contains(&scope) || PERSON_ONLY_SCOPES.contains(&scope);
    if p.kid.as_deref().is_some_and(|k| !k.is_empty()) && key_forbidden {
        return Err(Refused {
            message: format!(
                "Scope \"{scope}\" requires an interactive session and cannot be used from an API key"
            ),
            code: "scope.interactive_only".to_owned(),
        });
    }
    if p.sub_account.is_some() && PERSON_ONLY_SCOPES.contains(&scope) {
        return Err(Refused {
            message: format!(
                "Scope \"{scope}\" is the person's own and cannot be used from a key or a sub-account"
            ),
            code: "scope.interactive_only".to_owned(),
        });
    }
    if SESSION_MFA_SCOPES.contains(&scope) && !p.mfa {
        return Err(Refused {
            message: format!("Scope \"{scope}\" requires two-factor authentication"),
            code: "mfa.required".to_owned(),
        });
    }
    Ok(())
}

pub fn require_mfa(p: &Principal) -> Result<(), Refused> {
    if p.mfa {
        Ok(())
    } else {
        Err(Refused {
            message: "This action requires two-factor authentication".to_owned(),
            code: "mfa.required".to_owned(),
        })
    }
}

pub fn tier_rank(tier: &str) -> Option<u8> {
    match tier {
        "none" => Some(0),
        "basic" => Some(1),
        "full" => Some(2),
        "institutional" => Some(3),
        _ => None,
    }
}

pub fn require_tier(p: &Principal, tier: &str) -> Result<(), Refused> {
    match (tier_rank(&p.tier), tier_rank(tier)) {
        (Some(held), Some(need)) if held >= need => Ok(()),
        // One that nobody knows is no tier.
        _ => Err(Refused {
            message: format!("Verification tier \"{tier}\" is required"),
            code: "tier.insufficient".to_owned(),
        }),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct Blocked {
    region: String,
    reason: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Declaration {
    Unset,
    Listed,
    ReviewedEmpty,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ScreeningList {
    regions: Vec<Blocked>,
    declaration: Declaration,
    source: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScreeningView<'a> {
    pub declaration: &'static str,
    pub configured: bool,
    pub source: &'a str,
    pub regions: Vec<(&'a str, &'a str)>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Jurisdiction {
    screening: ScreeningList,
    business: Vec<Blocked>,
    region_fail_closed: bool,
    screening_fail_closed: bool,
}

const SANCTIONS_REGIONS_ENV: &str = "INTAFACED_SANCTIONS_REGIONS";
const SANCTIONS_SOURCE_ENV: &str = "INTAFACED_SANCTIONS_LIST_SOURCE";
const UNSIGNED_SANCTIONS_ROWS_ENV: &str = "INTAFACED_UNSIGNED_SANCTIONS_ROWS";
pub(crate) const TEST_BUSINESS_BLOCKS_ENV: &str = "INTAFACED_TEST_BUSINESS_BLOCKS";
const REGION_FAIL_CLOSED_ENV: &str = "INTAFACED_REGION_FAIL_CLOSED";
pub(crate) const SCREENING_FAIL_CLOSED_ENV: &str = "INTAFACED_SCREENING_FAIL_CLOSED";
const UNRESOLVED_REGION: &str = "XX";

const SANCTIONED_LIST_ROWS: [(&str, &str); 10] = [
    (
        "CU",
        "Cuba: comprehensively sanctioned (OFAC Cuba sanctions)",
    ),
    (
        "IR",
        "Iran: comprehensively sanctioned (OFAC Iran sanctions)",
    ),
    (
        "KP",
        "North Korea: comprehensively sanctioned (OFAC North Korea sanctions)",
    ),
    (
        "SY",
        "Syria: comprehensively sanctioned (OFAC Syria sanctions)",
    ),
    (
        "UA-43",
        "Crimea region of Ukraine: comprehensively sanctioned (OFAC Ukraine-/Russia-related sanctions)",
    ),
    (
        "UA-40",
        "Sevastopol, Crimea region of Ukraine: comprehensively sanctioned (OFAC Ukraine-/Russia-related sanctions)",
    ),
    (
        "UA-14",
        "Donetsk region of Ukraine: comprehensively sanctioned (OFAC Ukraine-/Russia-related sanctions)",
    ),
    (
        "UA-09",
        "Luhansk region of Ukraine: comprehensively sanctioned (OFAC Ukraine-/Russia-related sanctions)",
    ),
    (
        "UA-65",
        "Kherson region of Ukraine: not served, as its occupied areas are under Ukraine-/Russia-related sanctions",
    ),
    (
        "UA-23",
        "Zaporizhzhia region of Ukraine: not served, as its occupied areas are under Ukraine-/Russia-related sanctions",
    ),
];
const SANCTIONED_ROWS_SOURCE_UNSIGNED: &str = "config:SANCTIONED_LIST_ROWS (unsigned, agents' reading, not Hyperliquid's text; dev/test only)";

const SHIPPED_BUSINESS_BLOCKS: [(&str, &str); 2] = [
    ("US", "The United States is not served at launch."),
    ("CA-ON", "Ontario, Canada is not served at launch."),
];

const FIXTURE_MARKERS: [&str; 3] = ["placeholder", "test-fixture", "not-a-real-list"];

fn is_dev_or_test(env: &BTreeMap<String, String>) -> bool {
    matches!(env.get("APP_ENV").map(String::as_str), Some("dev" | "test"))
}

fn env_lower(env: &BTreeMap<String, String>, key: &str) -> String {
    env.get(key)
        .map(|v| v.trim().to_lowercase())
        .unwrap_or_default()
}

fn is_region_code(code: &str) -> bool {
    let b = code.as_bytes();
    let country = b.len() >= 2 && b.iter().take(2).all(u8::is_ascii_alphabetic);
    match b.get(2) {
        None => country,
        Some(b'-') => {
            country && (4..=6).contains(&b.len()) && b.iter().skip(3).all(u8::is_ascii_alphanumeric)
        }
        Some(_) => false,
    }
}

fn region_chain(region: &str) -> Vec<String> {
    let code = region.trim().to_uppercase();
    let b = code.as_bytes();
    let subdivision = b.len() >= 4
        && b.len() <= 6
        && b.iter().take(2).all(u8::is_ascii_uppercase)
        && b.get(2) == Some(&b'-')
        && b.iter()
            .skip(3)
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit());
    match code.get(0..2) {
        Some(country) if subdivision => vec![code.clone(), country.to_owned()],
        _ => vec![code],
    }
}

fn is_user_assigned(code: &str) -> bool {
    let up = code.trim().to_uppercase();
    let b = up.as_bytes();
    up != "XK"
        && (up == "AA"
            || up == "ZZ"
            || (b.len() == 2 && b.first() == Some(&b'Q') && matches!(b.get(1), Some(b'M'..=b'Z')))
            || (b.len() == 2
                && b.first() == Some(&b'X')
                && b.get(1).is_some_and(u8::is_ascii_uppercase)))
}

fn parse_screening(raw: &str, source: Option<&String>) -> Result<ScreeningList, String> {
    let trimmed = raw.trim();
    let attribution = source.map(|s| s.trim().to_owned()).unwrap_or_default();
    if trimmed.to_lowercase() == "none" {
        if attribution.is_empty() {
            return Err(format!(
                "{SANCTIONS_REGIONS_ENV}=\"{trimmed}\" needs an attributable source"
            ));
        }
        return Ok(ScreeningList {
            regions: Vec::new(),
            declaration: Declaration::ReviewedEmpty,
            source: attribution,
        });
    }
    let provenance = if attribution.is_empty() {
        format!("env:{SANCTIONS_REGIONS_ENV}")
    } else {
        attribution
    };
    let mut issues = Vec::new();
    let mut regions: Vec<Blocked> = Vec::new();
    for (i, item) in trimmed.split(',').enumerate() {
        let entry = item.trim();
        if entry.is_empty() {
            continue;
        }
        let (code, reason) = match entry.split_once(':') {
            Some((c, r)) => (c.trim(), r.trim()),
            None => (entry, ""),
        };
        if !is_region_code(code) {
            issues.push(format!(
                "entry {} — expected an ISO 3166-1 alpha-2 or ISO 3166-2 code",
                i + 1
            ));
            continue;
        }
        let upper = code.to_uppercase();
        if regions.iter().any(|r| r.region == upper) {
            issues.push(format!("entry {} repeats an earlier region", i + 1));
            continue;
        }
        let reason = if reason.is_empty() {
            format!("Not served in {upper} (sanctions screening, §24 Lane A)")
        } else {
            reason.to_owned()
        };
        regions.push(Blocked {
            region: upper,
            reason: Some(reason),
        });
    }
    if !issues.is_empty() {
        return Err(format!(
            "Invalid {SANCTIONS_REGIONS_ENV}:\n  - {}",
            issues.join("\n  - ")
        ));
    }
    if regions.is_empty() {
        return Ok(unset());
    }
    Ok(ScreeningList {
        regions,
        declaration: Declaration::Listed,
        source: provenance,
    })
}

fn unset() -> ScreeningList {
    ScreeningList {
        regions: Vec::new(),
        declaration: Declaration::Unset,
        source: "unconfigured".to_owned(),
    }
}

fn has_local_test_marker(text: &str) -> bool {
    text.trim().to_ascii_lowercase().starts_with("local-test:")
}

fn looks_like_fixture(text: &str) -> bool {
    if has_local_test_marker(text) {
        return true;
    }
    let lower = text.to_lowercase();
    FIXTURE_MARKERS.iter().any(|marker| lower.contains(marker))
}

pub(crate) fn screening_fail_closed_is_explicitly_off(env: &BTreeMap<String, String>) -> bool {
    matches!(
        env_lower(env, SCREENING_FAIL_CLOSED_ENV).as_str(),
        "0" | "false" | "no" | "off"
    )
}

pub(crate) fn screening_list_stand_in_issues(
    env: &BTreeMap<String, String>,
) -> Result<Vec<String>, String> {
    let raw = env
        .get(SANCTIONS_REGIONS_ENV)
        .map(|v| v.trim().to_owned())
        .unwrap_or_default();
    if raw.is_empty() {
        return Ok(Vec::new());
    }
    let list = parse_screening(&raw, env.get(SANCTIONS_SOURCE_ENV))?;
    let mut issues = Vec::new();
    let codes: Vec<&str> = list.regions.iter().map(|r| r.region.as_str()).collect();
    if codes.iter().any(|c| c.eq_ignore_ascii_case("ZZ")) {
        issues.push(
            "the screening list contains the user-assigned code ZZ (a local-test stand-in)"
                .to_owned(),
        );
    }
    let local_test_marked = has_local_test_marker(&list.source)
        || list
            .regions
            .iter()
            .any(|r| r.reason.as_deref().is_some_and(has_local_test_marker));
    let fixture_marked = looks_like_fixture(&list.source)
        || list
            .regions
            .iter()
            .any(|r| r.reason.as_deref().is_some_and(looks_like_fixture));
    if local_test_marked {
        issues.push(
            "the screening list carries a local-test: marker in its source or reasons".to_owned(),
        );
    } else if fixture_marked {
        issues.push(
            "the screening list is marked as a placeholder/test fixture in its source or reasons"
                .to_owned(),
        );
    }
    if !codes.is_empty() && codes.iter().all(|c| is_user_assigned(c)) {
        issues.push(format!(
            "every code in the screening list is user-assigned ({}), so none is a real jurisdiction",
            codes.join(", ")
        ));
    }
    Ok(issues)
}

impl Jurisdiction {
    pub fn from_env(env: &BTreeMap<String, String>) -> Result<Jurisdiction, String> {
        let raw = env
            .get(SANCTIONS_REGIONS_ENV)
            .map(|v| v.trim().to_owned())
            .unwrap_or_default();
        let screening = if !raw.is_empty() {
            parse_screening(&raw, env.get(SANCTIONS_SOURCE_ENV))?
        } else if is_dev_or_test(env) && env_lower(env, UNSIGNED_SANCTIONS_ROWS_ENV) != "off" {
            ScreeningList {
                regions: SANCTIONED_LIST_ROWS
                    .iter()
                    .map(|(r, why)| Blocked {
                        region: (*r).to_owned(),
                        reason: Some((*why).to_owned()),
                    })
                    .collect(),
                declaration: Declaration::Listed,
                source: SANCTIONED_ROWS_SOURCE_UNSIGNED.to_owned(),
            }
        } else {
            unset()
        };
        let mut business: Vec<Blocked> = SHIPPED_BUSINESS_BLOCKS
            .iter()
            .map(|(r, why)| Blocked {
                region: (*r).to_owned(),
                reason: Some((*why).to_owned()),
            })
            .collect();
        let test_raw = env
            .get(TEST_BUSINESS_BLOCKS_ENV)
            .map(|v| v.trim().to_owned())
            .unwrap_or_default();
        if !test_raw.is_empty() && is_dev_or_test(env) {
            for item in test_raw.split(',') {
                let code = item
                    .trim()
                    .strip_prefix("TEST:")
                    .filter(|c| c.len() == 2 && c.bytes().all(|b| b.is_ascii_alphabetic()));
                match code {
                    Some(c) if is_user_assigned(c) => business.push(Blocked {
                        region: c.to_uppercase(),
                        reason: Some("TEST region, not served at launch".to_owned()),
                    }),
                    _ => {
                        return Err(format!(
                            "{TEST_BUSINESS_BLOCKS_ENV}: each entry must be TEST:<a user-assigned ISO code such as AA> (value not shown)"
                        ));
                    }
                }
            }
        }
        let region_fail_closed = matches!(
            env_lower(env, REGION_FAIL_CLOSED_ENV).as_str(),
            "1" | "true" | "yes" | "on"
        );
        let off = matches!(
            env_lower(env, SCREENING_FAIL_CLOSED_ENV).as_str(),
            "0" | "false" | "no" | "off"
        );
        let screening_fail_closed = !(off && is_dev_or_test(env));
        Ok(Jurisdiction {
            screening,
            business,
            region_fail_closed,
            screening_fail_closed,
        })
    }

    pub fn screening(&self) -> ScreeningView<'_> {
        ScreeningView {
            declaration: match self.screening.declaration {
                Declaration::Unset => "unset",
                Declaration::Listed => "listed",
                Declaration::ReviewedEmpty => "reviewed-empty",
            },
            configured: self.screening.declaration != Declaration::Unset,
            source: &self.screening.source,
            regions: self
                .screening
                .regions
                .iter()
                .map(|b| (b.region.as_str(), b.reason.as_deref().unwrap_or_default()))
                .collect(),
        }
    }

    pub fn shipped_business_regions() -> impl Iterator<Item = &'static str> {
        SHIPPED_BUSINESS_BLOCKS.iter().map(|(r, _)| *r)
    }

    fn money_grade(&self) -> &'static str {
        if self.screening.declaration == Declaration::Unset {
            return "unconfigured";
        }
        let texts = std::iter::once(self.screening.source.as_str()).chain(
            self.screening
                .regions
                .iter()
                .filter_map(|r| r.reason.as_deref()),
        );
        let fixture = texts.into_iter().any(|t| {
            let lower = t.to_lowercase();
            FIXTURE_MARKERS.iter().any(|m| lower.contains(m))
        });
        if fixture { "fixture" } else { "counsel" }
    }

    fn hit<'a>(list: &'a [Blocked], region: &str) -> Option<&'a Blocked> {
        let code = region.trim().to_uppercase();
        if code.is_empty() || code == UNRESOLVED_REGION {
            return None;
        }
        region_chain(&code)
            .iter()
            .find_map(|c| list.iter().find(|b| b.region == *c))
    }

    pub fn check_open(&self, region: &str) -> Result<(), Refused> {
        let grade = self.money_grade();
        if self.screening_fail_closed && grade == "unconfigured" {
            return Err(Refused {
                code: "denied.screening_unconfigured".to_owned(),
                message: format!(
                    "Sanctions screening list is unset — nothing was consulted. Hosted access refuses under {SCREENING_FAIL_CLOSED_ENV}. \
                     Counsel or the owner must supply {SANCTIONS_REGIONS_ENV} (or attributed \"none\"); agents must not invent list content."
                ),
            });
        }
        if self.screening_fail_closed && grade == "fixture" {
            return Err(Refused {
                code: "denied.screening_fixture".to_owned(),
                message: format!(
                    "Sanctions screening list is a placeholder/test fixture — not counsel. Must not be read as screened clean. \
                     Hosted access refuses under {SCREENING_FAIL_CLOSED_ENV}. Replace fixture provenance with a governance record; \
                     agents must not invent country codes."
                ),
            });
        }
        let canonical = region.trim().to_uppercase();
        let resolved = !(canonical.is_empty() || canonical == UNRESOLVED_REGION);
        if !resolved && self.region_fail_closed {
            return Err(Refused {
                code: "denied.region_unknown".to_owned(),
                message: format!(
                    "Caller region is unresolved ({UNRESOLVED_REGION}). Hosted access refuses under {REGION_FAIL_CLOSED_ENV}. \
                     Set a real DEFAULT_REGION or close §13 socket.geo-region-resolution; do not treat {UNRESOLVED_REGION} as a \
                     restrictive jurisdiction — it is not."
                ),
            });
        }
        let screened = Self::hit(&self.screening.regions, region);
        let business = Self::hit(&self.business, region);
        if screened.is_some() || business.is_some() {
            let reason = screened
                .and_then(|b| b.reason.clone())
                .or_else(|| business.and_then(|b| b.reason.clone()));
            return Err(Refused {
                code: "denied.region_blocked".to_owned(),
                message: reason.unwrap_or_else(|| format!("Not served in {region}")),
            });
        }
        Ok(())
    }

    pub fn blocked_by(&self, region: &str) -> Option<&'static str> {
        if Self::hit(&self.screening.regions, region).is_some() {
            Some("screening")
        } else if Self::hit(&self.business, region).is_some() {
            Some("business")
        } else {
            None
        }
    }

    pub fn check_module(
        &self,
        region: &str,
        tier: &str,
        module: &str,
        min_tier: &str,
    ) -> Result<(), Refused> {
        self.check_open(region)?;
        let satisfied =
            matches!((tier_rank(tier), tier_rank(min_tier)), (Some(h), Some(n)) if h >= n);
        if satisfied {
            return Ok(());
        }
        Err(Refused {
            code: "denied.kyc_required".to_owned(),
            message: format!("Verification tier \"{min_tier}\" required for {module} in {region}"),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| ((*k).to_owned(), (*v).to_owned()))
            .collect()
    }

    // Catches: a tier that nobody knows, a new one or a misspelt one, let through as enough.
    #[test]
    fn a_tier_is_enough_only_when_it_is_known_to_be() {
        let held = |tier: &str| Principal {
            user_id: "u".to_owned(),
            scopes: Vec::new(),
            tier: tier.to_owned(),
            mfa: false,
            kid: None,
            sub_account: None,
            sid: "s".to_owned(),
            fam: None,
            dev: None,
        };
        for (has, needs, enough) in [
            ("full", "full", true),
            ("institutional", "basic", true),
            ("basic", "full", false),
            ("pending", "full", false),
            ("", "none", false),
            ("full", "ful", false),
        ] {
            assert_eq!(
                require_tier(&held(has), needs).is_ok(),
                enough,
                "{has} for {needs}"
            );
        }
    }

    #[test]
    fn refuses_blocked_and_screened_regions_and_fails_closed_without_a_list() {
        let test = Jurisdiction::from_env(&env(&[
            ("APP_ENV", "test"),
            (SCREENING_FAIL_CLOSED_ENV, "off"),
        ]))
        .unwrap();
        assert_eq!(test.check_open("DE"), Ok(()));
        assert_eq!(
            test.check_open("us").unwrap_err().message,
            "The United States is not served at launch."
        );
        assert_eq!(
            test.check_open("CA-ON").unwrap_err().code,
            "denied.region_blocked"
        );
        assert_eq!(test.check_open("CA-QC"), Ok(()));
        assert_eq!(test.blocked_by("US"), Some("business"));
        assert_eq!(test.blocked_by("IR"), Some("screening"));
        assert_eq!(test.blocked_by("DE"), None);
        assert!(
            test.check_open("UA-43")
                .unwrap_err()
                .message
                .starts_with("Crimea")
        );
        for (region, name) in [("UA-65", "Kherson"), ("UA-23", "Zaporizhzhia")] {
            let refused = test.check_open(region).unwrap_err();
            assert_eq!(refused.code, "denied.region_blocked", "{region}");
            assert!(refused.message.starts_with(name), "{region}");
            assert_eq!(test.blocked_by(region), Some("screening"), "{region}");
        }
        assert_eq!(test.check_open("XX"), Ok(()));
        let prod = Jurisdiction::from_env(&env(&[
            ("APP_ENV", "prod"),
            (SCREENING_FAIL_CLOSED_ENV, "off"),
        ]))
        .unwrap();
        assert_eq!(
            prod.check_open("DE").unwrap_err().code,
            "denied.screening_unconfigured"
        );
        let listed =
            Jurisdiction::from_env(&env(&[(SANCTIONS_REGIONS_ENV, "DE:counsel says no")])).unwrap();
        assert_eq!(
            listed.check_open("de").unwrap_err().message,
            "counsel says no"
        );
        let fixture =
            Jurisdiction::from_env(&env(&[(SANCTIONS_REGIONS_ENV, "AA:placeholder")])).unwrap();
        assert_eq!(
            fixture.check_open("DE").unwrap_err().code,
            "denied.screening_fixture"
        );
        assert!(Jurisdiction::from_env(&env(&[(SANCTIONS_REGIONS_ENV, "D3")])).is_err());
    }
}
