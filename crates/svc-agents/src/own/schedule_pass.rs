//! ONE SCHEDULE PASS NOW, FOR THE JOURNEY STACK: `POST /internal/jobs/schedule-pass`.
//!
//! The own agents' due-run workers tick on the schedule timer (`AGENTS_SCHEDULE_TICK_MS`). A journey that shows a
//! cancelled schedule runs no further occurrence (J-agents-07 #4) asks for one tick here instead of waiting out the
//! schedule's interval. The door runs one whole tick, the same [`tick_schedules`] the timer runs with the same workers,
//! and answers what it did: the run keys it claimed and how many runs a crash left behind it resumed.
//!
//! A tick already running is waited out first, then the door's own tick runs, so the tick it reports began after the
//! call and saw everything written before it. The timer's tick still skips while a tick runs, as a timer run never
//! overlapped the last one. It runs only what the timer runs anyway; with the timer off (`AGENTS_SCHEDULE_TICK_MS`
//! blank, as in production) it refuses `agents.schedule_workers_off` and runs nothing. Only the stack's own signed caller
//! (`local-test-stack`) is answered, so no customer request and no other service reaches it.

use std::sync::{Mutex, MutexGuard, TryLockError};

use service_kit::json::Json;
use service_kit::server::{Request, Response};
use service_kit::telemetry::Logger;

use crate::door::{AgentsDoor, system_now};
use crate::own::automation::{AutoRuns, Tick, tick_schedules};
use crate::runtime::Rt;

pub const PATH: &str = "/internal/jobs/schedule-pass";
/// The only callers answered.
pub const CALLERS: [&str; 1] = ["local-test-stack"];

/// The due-run workers' ticks, one at a time: the timer's and the door's.
pub struct SchedulePass {
    gate: Mutex<()>,
    /// How many workers wake together each tick; `None` while the timer is off.
    workers: Option<u32>,
    log: Option<Logger>,
}

impl SchedulePass {
    /// The timer off: the door refuses and nothing ticks.
    pub fn off() -> SchedulePass {
        SchedulePass::new(None, None)
    }

    /// `workers` as the timer runs them (`None`: the timer is off); `log` gets a run's fault, as the timer's does.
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

    /// The timer's tick: skipped while a tick runs; a failed tick is the timer's error, as before.
    pub fn tick(&self, door: &AgentsDoor) -> Result<(), String> {
        let _held = match self.gate.try_lock() {
            Ok(g) => g,
            Err(TryLockError::WouldBlock) => return Ok(()),
            Err(TryLockError::Poisoned(p)) => p.into_inner(),
        };
        self.run(door, self.workers.unwrap_or(1)).map(|_| ())
    }

    /// The door's tick: waits out a tick already running, then runs a whole one of its own.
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

/// The door, when the request is for it; `caller` is the service the request is signed as.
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
