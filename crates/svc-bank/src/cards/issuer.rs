use sha2::{Digest, Sha256};

use super::terms::PartnerTerms;
use crate::errors::Refusal;
use crate::partner::refuse;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Programme {
    pub id: &'static str,
    pub simulated: bool,
    pub display_name: &'static str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Handle {
    pub issuer_ref: String,
    pub pan_tail: String,
}

#[derive(Debug)]
pub enum Issuer {
    None,
    Sim(Box<PartnerTerms>),
    SimNotLive,
}

const NO_ISSUER: &str =
    "No card issuer is configured \u{2014} this deployment has no card programme";
const NOT_LIVE: &str = "card-sim is not a live issuer \u{2014} this deployment will not issue or authorise as if a BIN exists";

fn no_issuer(what: &str) -> Refusal {
    refuse(
        "bank.no_card_issuer",
        format!(
            "No card issuer is configured \u{2014} this deployment has no card partner to {what}"
        ),
    )
}

fn not_live() -> Refusal {
    refuse("bank.card_sim_not_live", NOT_LIVE)
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    bytes.iter().fold(String::new(), |mut s, b| {
        let _ = write!(s, "{b:02x}");
        s
    })
}

pub fn sha256_hex(text: &str) -> String {
    hex(&Sha256::digest(text.as_bytes()))
}

fn hex_prefix(h: &str, from: usize, to: usize) -> u64 {
    u64::from_str_radix(h.get(from..to).unwrap_or("0"), 16).unwrap_or(0)
}

impl Issuer {
    pub fn for_setting(setting: &str, live: bool, partner: PartnerTerms) -> Issuer {
        match setting {
            "card-sim" if live => Issuer::SimNotLive,
            "card-sim" => Issuer::Sim(Box::new(PartnerTerms {
                test: true,
                ..partner
            })),
            _ => Issuer::None,
        }
    }

    pub fn sim(partner: PartnerTerms) -> Issuer {
        Issuer::for_setting("card-sim", false, partner)
    }

    pub fn programme(&self) -> Programme {
        match self {
            Issuer::None => Programme {
                id: "none",
                simulated: true,
                display_name: "No card programme",
            },
            Issuer::Sim(_) | Issuer::SimNotLive => Programme {
                id: "card-sim",
                simulated: true,
                display_name: "Simulated card (no card programme)",
            },
        }
    }

    pub fn mutation_refuse(&self) -> Option<&'static str> {
        matches!(self, Issuer::SimNotLive).then_some("bank.card_sim_not_live")
    }

    pub fn sim_partner(&self) -> Option<&PartnerTerms> {
        match self {
            Issuer::Sim(partner) => Some(partner),
            _ => None,
        }
    }

    pub fn issue(&self, card_id: &str) -> Result<Handle, Refusal> {
        match self {
            Issuer::None => Err(refuse("bank.no_card_issuer", NO_ISSUER)),
            Issuer::SimNotLive => Err(not_live()),
            Issuer::Sim(_) => Ok(Handle {
                issuer_ref: format!("card-sim:{card_id}"),
                pan_tail: format!("{:04}", hex_prefix(&sha256_hex(card_id), 0, 8) % 10_000),
            }),
        }
    }

    pub fn set_status(&self) -> Result<(), Refusal> {
        match self {
            Issuer::None => Err(refuse("bank.no_card_issuer", NO_ISSUER)),
            Issuer::SimNotLive => Err(not_live()),
            Issuer::Sim(_) => Ok(()),
        }
    }

    pub fn respond_to_authorization(&self) -> Result<(), Refusal> {
        self.set_status()
    }

    pub fn partner_terms(&self) -> Result<PartnerTerms, Refusal> {
        match self {
            Issuer::None => Err(no_issuer("ask")),
            Issuer::SimNotLive => Err(not_live()),
            Issuer::Sim(partner) => Ok(partner.as_ref().clone()),
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, reason = "a test")]
    use super::*;

    #[test]
    fn no_issuer_refuses_and_the_simulator_in_a_live_posture_refuses_every_mutation() {
        assert!(Issuer::None.issue("x").is_err());
        let live = Issuer::for_setting("card-sim", true, PartnerTerms::nothing_reported());
        assert_eq!(live.mutation_refuse(), Some("bank.card_sim_not_live"));
        assert!(live.issue("x").is_err());
        let sim = Issuer::for_setting("card-sim", false, PartnerTerms::nothing_reported());
        assert_eq!(sim.issue("x").unwrap().issuer_ref, "card-sim:x");
    }
}
