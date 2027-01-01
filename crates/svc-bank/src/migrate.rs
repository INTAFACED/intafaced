use std::io::Write;

use service_kit::migrate::Migrations;

pub const FILES: [(&str, &str); 35] = [
    (
        "20261222090000_auto_invest_starts_at.sql",
        include_str!("../migrations/20261222090000_auto_invest_starts_at.sql"),
    ),
    (
        "20261223010000_own_moves_out.sql",
        include_str!("../migrations/20261223010000_own_moves_out.sql"),
    ),
    (
        "20261231110500_card_notices.sql",
        include_str!("../migrations/20261231110500_card_notices.sql"),
    ),
    (
        "20261231114600_weekly_earnings.sql",
        include_str!("../migrations/20261231114600_weekly_earnings.sql"),
    ),
    (
        "20261231115300_card_purpose.sql",
        include_str!("../migrations/20261231115300_card_purpose.sql"),
    ),
    (
        "20261231120000_test_bills.sql",
        include_str!("../migrations/20261231120000_test_bills.sql"),
    ),
    (
        "20261231121100_dated_bills.sql",
        include_str!("../migrations/20261231121100_dated_bills.sql"),
    ),
    (
        "20261231122000_partner_moves.sql",
        include_str!("../migrations/20261231122000_partner_moves.sql"),
    ),
    (
        "20261231131000_bank_orders.sql",
        include_str!("../migrations/20261231131000_bank_orders.sql"),
    ),
    (
        "20261231132000_arrivals.sql",
        include_str!("../migrations/20261231132000_arrivals.sql"),
    ),
    (
        "20261231134000_purchase_status.sql",
        include_str!("../migrations/20261231134000_purchase_status.sql"),
    ),
    (
        "20261231134900_payday_manual_from.sql",
        include_str!("../migrations/20261231134900_payday_manual_from.sql"),
    ),
    (
        "20261231150000_bill_payee.sql",
        include_str!("../migrations/20261231150000_bill_payee.sql"),
    ),
    (
        "20261231152500_received_invoices.sql",
        include_str!("../migrations/20261231152500_received_invoices.sql"),
    ),
    (
        "20261231163500_bank_bill_receipts.sql",
        include_str!("../migrations/20261231163500_bank_bill_receipts.sql"),
    ),
    (
        "20261231164500_card_medium.sql",
        include_str!("../migrations/20261231164500_card_medium.sql"),
    ),
    (
        "20261231170500_pass_medium.sql",
        include_str!("../migrations/20261231170500_pass_medium.sql"),
    ),
    (
        "20261231171000_payment_decisions.sql",
        include_str!("../migrations/20261231171000_payment_decisions.sql"),
    ),
    (
        "20261231173000_sale_attempts.sql",
        include_str!("../migrations/20261231173000_sale_attempts.sql"),
    ),
    (
        "20261231194000_repeat_payment.sql",
        include_str!("../migrations/20261231194000_repeat_payment.sql"),
    ),
    (
        "20261231195500_arrivals_at.sql",
        include_str!("../migrations/20261231195500_arrivals_at.sql"),
    ),
    (
        "20261231212500_invoice_due_day.sql",
        include_str!("../migrations/20261231212500_invoice_due_day.sql"),
    ),
    (
        "20261231223000_pay_in_since.sql",
        include_str!("../migrations/20261231223000_pay_in_since.sql"),
    ),
    (
        "20270101052000_monthly_bills.sql",
        include_str!("../migrations/20270101052000_monthly_bills.sql"),
    ),
    (
        "20270101054500_payday_retry.sql",
        include_str!("../migrations/20270101054500_payday_retry.sql"),
    ),
    (
        "20270101073000_bank_statements.sql",
        include_str!("../migrations/20270101073000_bank_statements.sql"),
    ),
    (
        "20270101073500_daily_attempts.sql",
        include_str!("../migrations/20270101073500_daily_attempts.sql"),
    ),
    (
        "20270101075000_bank_receipts.sql",
        include_str!("../migrations/20270101075000_bank_receipts.sql"),
    ),
    (
        "20270101120000_shop_payments.sql",
        include_str!("../migrations/20270101120000_shop_payments.sql"),
    ),
    (
        "20270101130000_till.sql",
        include_str!("../migrations/20270101130000_till.sql"),
    ),
    (
        "20270101160000_shop.sql",
        include_str!("../migrations/20270101160000_shop.sql"),
    ),
    (
        "20270101170000_shop_rail.sql",
        include_str!("../migrations/20270101170000_shop_rail.sql"),
    ),
    (
        "20270101180000_shop_refunds.sql",
        include_str!("../migrations/20270101180000_shop_refunds.sql"),
    ),
    (
        "20270101190000_shop_sure_ends.sql",
        include_str!("../migrations/20270101190000_shop_sure_ends.sql"),
    ),
    (
        "20270101190000_till_staff.sql",
        include_str!("../migrations/20270101190000_till_staff.sql"),
    ),
];

pub const DEFAULT_URL: &str = "postgres://svc_bank:svc_bank@localhost:5433/intafaced";

pub const MIGRATIONS: Migrations = Migrations {
    schema: "bank",
    files: &FILES,
    default_url: DEFAULT_URL,
};

pub fn run(url: &str, out: &mut impl Write) -> Result<(), String> {
    MIGRATIONS.run(url, out)
}
