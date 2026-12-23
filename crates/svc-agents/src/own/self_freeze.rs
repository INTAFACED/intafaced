use super::OwnRefusal;
use super::desk::{DeskAccount, SupportDesk};
use crate::self_freeze::{OWNER_FREEZE_UNREAD, OWNER_FROZEN_SELF, Reading, SelfFreezeRead};

pub fn assert_not_self_frozen(
    user_id: &str,
    freeze: Option<&dyn SelfFreezeRead>,
) -> Result<(), OwnRefusal> {
    let Some(freeze) = freeze else {
        return Err(OwnRefusal::new(OWNER_FREEZE_UNREAD));
    };
    match freeze.read(user_id) {
        Err(_) => Err(OwnRefusal::new(OWNER_FREEZE_UNREAD)),
        Ok(Reading::Open) => Ok(()),
        Ok(Reading::Frozen { since }) => Err(match since {
            Some(s) => OwnRefusal::with(OWNER_FROZEN_SELF, [("since", s)]),
            None => OwnRefusal::new(OWNER_FROZEN_SELF),
        }),
    }
}

pub fn assert_owner_active(
    owner_id: &str,
    accounts: Option<&dyn SupportDesk>,
    freeze: Option<&dyn SelfFreezeRead>,
) -> Result<(), OwnRefusal> {
    let read = accounts.map_or(DeskAccount::Unread, |a| a.read_account(owner_id));
    let DeskAccount::Ok { status, .. } = read else {
        return Err(OwnRefusal::new("agents.identity.owner_unread"));
    };
    if status == "frozen" {
        return Err(OwnRefusal::new("agents.identity.owner_frozen"));
    }
    if status != "active" {
        return Err(OwnRefusal::new("agents.identity.owner_inactive"));
    }
    assert_not_self_frozen(owner_id, freeze)
}
