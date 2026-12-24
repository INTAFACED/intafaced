use std::sync::{Mutex, MutexGuard, TryLockError};

use service_kit::json::Json;
use service_kit::server::{Request, Response};
use service_kit::telemetry::Logger;

use crate::door::{AgentsDoor, system_now};
use crate::own::automation::{AutoRuns, Tick, tick_schedules};
use crate::runtime::Rt;

pub const PATH: &str = "/internal/jobs/schedule-pass";
pub const CALLERS: [&str; 1] = ["local-test-stack"];

pub struct SchedulePass {
    gate: Mutex<()>,
    workers: Option<u32>,
    log: Option<Logger>,
}

impl SchedulePass {
    pub fn off() -> SchedulePass {
        SchedulePass::new(None, None)
    }

    pub fn new(workers: Option<u32>, log: Option<Logger>) -> SchedulePass {
        SchedulePass {
            gate: Mutex::new(()),
            workers,
            log,
        }
    }

    pub fn workers(&self) -> Option<u32> {
        self.workers
    }

    pub fn tick(&self, door: &AgentsDoor) -> Result<(), String> {
        crate::timers::mark_backoff_eligible();
        let _held = match self.gate.try_lock() {
            Ok(g) => g,
            Err(TryLockError::WouldBlock) => {
                crate::timers::note_work();
                return Ok(());
            }
            Err(TryLockError::Poisoned(p)) => p.into_inner(),
        };
        let tick = self.run(door, self.workers.unwrap_or(1))?;
        if !tick.runs.is_empty() || tick.resumed > 0 {
            crate::timers::note_work();
        }
        Ok(())
    }

    pub fn pass(&self, door: &AgentsDoor) -> Result<Tick, String> {
        let workers = self
            .workers
            .ok_or_else(|| "the schedule timer is off".to_owned())?;
        let _held: MutexGuard<'_, ()> = self.gate.lock().unwrap_or_else(|p| p.into_inner());
        self.run(door, workers)
    }

    fn run(&self, door: &AgentsDoor, workers: u32) -> Result<Tick, String> {
        let pool = door.store().pool().map_err(|e| e.to_string())?;
        let warn = |msg: &str, detail: &str| {
            if let Some(log) = &self.log {
                log.warn(vec![("detail", Json::str(detail))], msg);
            }
        };
        let runs = AutoRuns {
            x: Rt {
                rt: door.runtime(),
                pool,
                gateway: &door.gateway().gateway,
                m: door.metering(),
                now: system_now(),
            },
            cadence: door.own().cadence,
            log: Some(&warn),
            pause: None,
        };
        tick_schedules(&runs, workers)
            .map_err(|e| format!("own agent schedules did not tick: {e:?}"))
    }
}

fn reply(status: u16, body: Json) -> Response {
    Response {
        status,
        body: body.compact(),
    }
}

fn refusal(status: u16, code: &str, message: &str) -> Response {
    reply(
        status,
        Json::obj([("error", Json::str(message)), ("code", Json::str(code))]),
    )
}

pub fn answer(
    door: &AgentsDoor,
    req: &Request<'_>,
    caller: impl FnOnce() -> Option<String>,
) -> Option<Response> {
    let path = req.url.split_once('?').map_or(req.url, |(p, _)| p);
    if req.method != "POST" || path != PATH {
        return None;
    }
    let Some(caller) = caller() else {
        return Some(refusal(
            401,
            "agents.unauthenticated",
            "service credentials required",
        ));
    };
    if !CALLERS.contains(&caller.as_str()) {
        return Some(refusal(
            403,
            "agents.schedule_pass_forbidden",
            "one schedule pass is run for the journey stack only",
        ));
    }
    let passes = door.schedule_pass();
    if passes.workers().is_none() {
        return Some(refusal(
            409,
            "agents.schedule_workers_off",
            "the schedule timer is off (AGENTS_SCHEDULE_TICK_MS), so no schedule pass runs",
        ));
    }
    Some(match passes.pass(door) {
        Ok(tick) => {
            if let Some(log) = &passes.log {
                log.info(
                    vec![
                        ("caller", Json::str(&caller)),
                        (
                            "claimed",
                            Json::int(i64::try_from(tick.runs.len()).unwrap_or(i64::MAX)),
                        ),
                    ],
                    "schedule pass run by its job door",
                );
            }
            reply(
                200,
                Json::obj([
                    ("ok", Json::Bool(true)),
                    (
                        "runs",
                        Json::Array(tick.runs.into_iter().map(Json::String).collect()),
                    ),
                    (
                        "resumed",
                        Json::int(i64::try_from(tick.resumed).unwrap_or(i64::MAX)),
                    ),
                ]),
            )
        }
        Err(e) => {
            if let Some(log) = &passes.log {
                log.error(
                    vec![("err", Json::str(e))],
                    "schedule pass run by its job door failed",
                );
            }
            refusal(
                500,
                "agents.schedule_pass_failed",
                "the schedule pass failed; its log line names why",
            )
        }
    })
}
