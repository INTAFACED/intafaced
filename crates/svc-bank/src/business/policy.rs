pub const ROLES: [&str; 8] = [
    "admin",
    "maker",
    "checker",
    "signer",
    "editor",
    "viewer",
    "security_auditor",
    "non_signing_admin",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Capability {
    View,
    Propose,
    Approve,
    Sign,
    ManageTeam,
}

pub fn capabilities(role: &str) -> &'static [Capability] {
    use Capability::{Approve, ManageTeam, Propose, Sign, View};
    match role {
        "admin" => &[View, Propose, Approve, Sign, ManageTeam],
        "non_signing_admin" => &[View, Propose, Approve, ManageTeam],
        "maker" | "editor" => &[View, Propose],
        "checker" => &[View, Approve],
        "signer" => &[View, Sign],
        "viewer" | "security_auditor" => &[View],
        _ => &[],
    }
}

pub fn role_can(role: &str, capability: Capability) -> bool {
    capabilities(role).contains(&capability)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn has_a_capability_row_for_every_role() {
        for r in ROLES {
            assert!(role_can(r, Capability::View), "{r}");
        }
        assert!(capabilities("owner").is_empty());
    }

    #[test]
    fn each_role_holds_exactly_its_capabilities() {
        use Capability::{Approve, ManageTeam, Propose, Sign, View};
        let all = [View, Propose, Approve, Sign, ManageTeam];
        let table: [(&str, &[Capability]); 8] = [
            ("admin", &all),
            ("non_signing_admin", &[View, Propose, Approve, ManageTeam]),
            ("maker", &[View, Propose]),
            ("editor", &[View, Propose]),
            ("checker", &[View, Approve]),
            ("signer", &[View, Sign]),
            ("viewer", &[View]),
            ("security_auditor", &[View]),
        ];
        for (role, can) in table {
            for c in all {
                assert_eq!(role_can(role, c), can.contains(&c), "{role} {c:?}");
            }
        }
    }
}
