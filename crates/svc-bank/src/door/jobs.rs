use service_kit::json::Json;
use service_kit::s2s_verify::BodyBind;
use service_kit::server::{Request, Response};

use super::rest::{fastify_error, read_body, reply};
use super::{BankDoor, Slice};
use crate::errors::BankError;
use crate::restore_watermark::{self, BANK_SCHEMA};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct JobDoor {
    pub path: &'static str,
    pub slice: Slice,
}

const fn job(path: &'static str, slice: Slice) -> JobDoor {
    JobDoor { path, slice }
}

pub const JOB_DOORS: [JobDoor; 6] = [
    job("/internal/jobs/run-due-transfers", Slice::Transfers),
    job("/internal/jobs/accrue-interest", Slice::Earn),
    job("/internal/jobs/payin-sim/paid", Slice::Ramps),
    job("/internal/jobs/payin-sim/returned", Slice::Ramps),
    job("/internal/jobs/pay-yourself/run-due", Slice::Automations),
    job("/internal/jobs/run-income-sorter", Slice::Automations),
];

pub const RESTORE_WATERMARK: &str = "/internal/restore/watermark";
pub const PARTNER_RESERVES: &str = "/internal/capital/partner-reserves";

pub fn job_refuse(e: &BankError) -> Response {
    reply(400, &e.message, e.row.code)
}

fn unauthenticated() -> Response {
    reply(401, "service credentials required", "bank.unauthenticated")
}

pub fn not_ported(slice: Slice) -> Response {
    Response {
        status: 500,
        body: Json::obj([(
            "error",
            Json::str(format!(
                "svc-bank in Rust: the {} slice is not ported",
                slice.name()
            )),
        )])
        .compact(),
    }
}

const RUN_DUE_TRANSFERS: &str = "/internal/jobs/run-due-transfers";

pub(crate) fn thrown(message: &str) -> Response {
    Response {
        status: 500,
        body: Json::obj([
            ("statusCode", Json::int(500)),
            ("error", Json::str("Internal Server Error")),
            ("message", Json::str(message)),
        ])
        .compact(),
    }
}

fn run_due_transfers(door: &BankDoor) -> Response {
    let w = &door.transfers;
    if !w.settings.scheduled_transfers {
        return reply(
            503,
            "scheduled transfers are disabled",
            "bank.transfers_disabled",
        );
    }
    let limit = w.settings.batch_size.map(|b| {
        f64::from(i32::try_from(b.clamp(i64::from(i32::MIN), i64::from(i32::MAX))).unwrap_or(0))
    });
    match door.transfers_deps(|d| {
        crate::transfers::schedules::run_due(
            d,
            limit,
            crate::transfers::calendar::MAX_CATCH_UP_PER_PASS,
        )
    }) {
        Ok(report) => Response {
            status: 200,
            body: report.json().compact(),
        },
        Err(crate::errors::Refusal::Bank(e)) => job_refuse(&e),
        Err(crate::errors::Refusal::Trpc(e)) => thrown(&e.message),
        Err(crate::errors::Refusal::Other(m)) => thrown(&m),
    }
}

const ACCRUE_INTEREST: &str = "/internal/jobs/accrue-interest";

pub(crate) fn thrown_refusal(r: crate::errors::Refusal) -> Response {
    match r {
        crate::errors::Refusal::Bank(e) => {
            fastify_error(500, e.row.code, "Internal Server Error", &e.message)
        }
        crate::errors::Refusal::Trpc(e) => thrown(&e.message),
        crate::errors::Refusal::Other(m) => thrown(&m),
    }
}

fn accrue_interest(door: &BankDoor) -> Response {
    if !door.earn.interest_accrual {
        return reply(
            503,
            "interest accrual is disabled",
            "bank.interest_accrual_disabled",
        );
    }
    let now = door.now();
    match door.earn_deps(now, |d| crate::earn::service::accrue_all(d, now)) {
        Ok(report) => Response {
            status: 200,
            body: report.json(false).compact(),
        },
        Err(r) => thrown_refusal(r),
    }
}

pub(crate) fn ok(body: &Json) -> Response {
    Response {
        status: 200,
        body: body.compact(),
    }
}

pub(crate) fn job_failed(r: crate::errors::Refusal) -> Response {
    match r {
        crate::errors::Refusal::Bank(e) => job_refuse(&e),
        r => thrown_refusal(r),
    }
}

fn job_caller(door: &BankDoor, req: &Request<'_>) -> Option<String> {
    door.service(req, BodyBind::Require)
        .filter(|s| s != "svc-edge")
}

pub fn answer(door: &BankDoor, req: &Request<'_>) -> Option<Response> {
    if req.method != "POST" {
        return None;
    }
    let path = req.url.split_once('?').map_or(req.url, |(p, _)| p);
    let ops_read = path == RESTORE_WATERMARK || path == PARTNER_RESERVES;
    let job = JOB_DOORS.iter().find(|d| d.path == path);
    if !ops_read && job.is_none() {
        return None;
    }
    let body = match read_body(req) {
        Ok(b) => b,
        Err(res) => return Some(res),
    };
    let Some(caller) = job_caller(door, req) else {
        return Some(unauthenticated());
    };
    if let Some(j) = job {
        if j.path == RUN_DUE_TRANSFERS {
            return Some(run_due_transfers(door));
        }
        if j.path == ACCRUE_INTEREST {
            return Some(accrue_interest(door));
        }
        if j.slice == Slice::Ramps {
            return Some(crate::ramps::onramp::job(door, j.path, &body));
        }
        if j.slice == Slice::Automations {
            return Some(
                door.automations_deps(door.now(), |d| {
                    crate::automations::router::job(d, j.path, &body)
                })
                .unwrap_or_else(|| not_ported(Slice::Automations)),
            );
        }
        return Some(not_ported(j.slice));
    }
    if caller != "svc-ops" {
        return Some(reply(403, "caller not allowed", "bank.caller_forbidden"));
    }
    if path == PARTNER_RESERVES {
        return Some(crate::card_ops_desk::reserves::door(door));
    }
    Some(
        match restore_watermark::read(door.store(), door.now(), BANK_SCHEMA) {
            Ok(read) => Response {
                status: 200,
                body: read.compact(),
            },
            Err(e) => match e.code.as_deref() {
                Some(code) => fastify_error(500, code, "Internal Server Error", &e.message),
                None => Response {
                    status: 500,
                    body: Json::obj([
                        ("statusCode", Json::int(500)),
                        ("error", Json::str("Internal Server Error")),
                        ("message", Json::str(e.message)),
                    ])
                    .compact(),
                },
            },
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_job_route_is_named_once() {
        let mut paths: Vec<&str> = JOB_DOORS.iter().map(|d| d.path).collect();
        paths.sort_unstable();
        paths.dedup();
        assert_eq!(paths.len(), JOB_DOORS.len());
    }
}
