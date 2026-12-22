R = 'crates/svc-bank/src/'
P = []


def p(i, f, a, b, w):
    P.append((i, R + f, a, b, w))


T = 'transfers_ spaces_'
p('A01', 'spaces/shared.rs', 'if from_owner != caller && role_of(c, from_space_id, caller)?.is_some() {', 'if false && from_owner != caller && role_of(c, from_space_id, caller)?.is_some() {', 'a member takes money out of a shared pot')
p('A02', 'spaces/shared.rs', 'if role_of(c, to_space_id, caller)?.as_deref() == Some("viewer") {', 'if false && role_of(c, to_space_id, caller)?.as_deref() == Some("viewer") {', 'a viewer moves money into a shared pot')
p('A03', 'transfers/moves.rs', 'lock_end(s.locked_until, s.unlocks_at, now)', 'lock_end(None, None, now)', 'money leaves a locked space')
p('A04', 'transfers/moves.rs', 'let (Some(p), Some(_)) = (&partner, &to_partner) else {', 'let Some(p) = partner.as_ref().or(to_partner.as_ref()) else {', 'a move with one side at the partner bank goes through')
p('A05', 'partner/mod.rs', '        if !booked\n            && self\n', '        if self\n', 'a lost reply and a paused rail: a payment that left is called refused')
p('A06', 'partner/mod.rs', '            if asked.from != req.from\n                || asked.amount != req.amount\n                || asked.method != req.method', '            if asked.from != req.from\n                || asked.method != req.method', 'the same payment key with another amount is answered as the first')
p('A07', 'partner/mod.rs', '.read(&req.from.user_id, |s| s.bank_rail != "test")\n        {\n            let rail = if req.method == "ach"', '.read(&req.from.user_id, |_| false)\n        {\n            let rail = if req.method == "ach"', 'a payment leaves although the rail is off')
p('A08', 'partner/custody.rs', '    pub fn pay(&self, req: &PaymentRequest, now: Instant) -> Result<Payment, Refusal> {\n        assert_stop_open(self.custody.store, PARTNER_ID, "bank_move")?;\n', '    pub fn pay(&self, req: &PaymentRequest, now: Instant) -> Result<Payment, Refusal> {\n', 'a payment at the partner passes the operator stop')
p('A09', 'partner/custody.rs', '    pub fn pay(&self, req: &PaymentRequest, now: Instant) -> Result<Payment, Refusal> {\n        assert_stop_open(self.custody.store, PARTNER_ID, "bank_move")?;\n        assert_posting_enabled(self.custody.freeze, self.custody.store, "bank_move", true)?;\n', '    pub fn pay(&self, req: &PaymentRequest, now: Instant) -> Result<Payment, Refusal> {\n        assert_stop_open(self.custody.store, PARTNER_ID, "bank_move")?;\n', 'a payment at the partner passes the platform freeze')
p('A10', 'partner/custody.rs', '    pub fn move_(&self, req: &MoveRequest, now: Instant) -> Result<Move, Refusal> {\n        assert_stop_open(self.custody.store, PARTNER_ID, "bank_move")?;\n        assert_posting_enabled(self.custody.freeze, self.custody.store, "bank_move", true)?;\n', '    pub fn move_(&self, req: &MoveRequest, now: Instant) -> Result<Move, Refusal> {\n        assert_stop_open(self.custody.store, PARTNER_ID, "bank_move")?;\n', 'a move at the partner passes the platform freeze')
p('A11', 'door/mod.rs', 'access::require_scope(p, g.scope).map_err(TrpcError::guard)?;', 'let _ = access::require_scope(p, g.scope);', 'a door no longer asks for its permission')
p('A12', 'door/mod.rs', 'if let Some(r) = g.region {', 'if let Some(r) = g.region.filter(|_| false) {', 'region and identity level are not checked')
p('A13', 'door/mod.rs', '&& (p.kid.is_some() || p.sub_account.is_some())', '&& false && (p.kid.is_some() || p.sub_account.is_some())', 'an API key passes where only a sign-in may')
p('A14', 'main.rs', '                door.transfers_deps(|d| Ok(outcomes(transfers::holds::sweep(d, i64::from(batch)))))', '                let _ = batch;\n                Ok(Vec::new())', 'the job that finishes held payments does nothing')
F = {'A01': T, 'A02': T, 'A03': T, 'A04': T, 'A05': 'bills_ partner_ business_', 'A06': 'bills_ partner_ business_', 'A07': 'bills_ partner_ business_', 'A08': 'bills_ partner_ business_ ops_desk', 'A09': 'bills_ partner_ business_ ops_desk', 'A10': 'partner_ transfers_ ops_desk', 'A11': 'guard_grid wire_replay', 'A12': 'guard_grid wire_replay', 'A13': 'guard_grid wire_replay', 'A14': 'recovery boot transfers_'}
