#![allow(
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::indexing_slicing,
    reason = "a test: a failure is the point"
)]

use std::sync::Barrier;

use svc_agents::db;
use svc_agents::runtime::runs;

use crate::support;
use support::TestDb;

const RACERS: usize = 8;
const ROUNDS: usize = 200;

#[test]
fn the_same_request_id_admitted_at_once_is_one_run_and_every_caller_gets_it_never_a_unique_violation()
 {
    let Some(db) = TestDb::new() else {
        eprintln!("skipped: no TEST_DATABASE_URL");
        return;
    };
    let mut sink = Vec::new();
    svc_agents::migrate::run(&db.url, false, &mut sink).unwrap();
    let session: String = db
        .client()
        .query_one(
            "INSERT INTO agents.agent_sessions (user_id, agent_id, guardrail, guardrail_version)
             VALUES ('user-race', 'agent-race', '{\"limits\":{}}'::jsonb, 1) RETURNING id::text",
            &[],
        )
        .unwrap()
        .get(0);
    let store = db::open(&db.url, "svc-agents", RACERS, false).unwrap();
    let pool = store.pool().unwrap();

    for round in 0..ROUNDS {
        let request = format!("race:{round}");
        let barrier = Barrier::new(RACERS);
        let answers: Vec<_> = std::thread::scope(|s| {
            let handles: Vec<_> = (0..RACERS)
                .map(|_| {
                    s.spawn(|| {
                        barrier.wait();
                        runs::admit(pool, "user-race", &session, &request, "agent-race", None)
                    })
                })
                .collect();
            handles.into_iter().map(|h| h.join().unwrap()).collect()
        });
        let mut ids = Vec::new();
        let mut fresh = 0;
        for answer in answers {
            match answer {
                Ok((run, inserted)) => {
                    assert_eq!(run.request_id, request);
                    assert_eq!(run.run_key, runs::run_key_of(&session, &request));
                    fresh += usize::from(inserted);
                    ids.push(run.id);
                }
                Err(e) => panic!(
                    "round {round}: a racing admit failed instead of answering the stored run: {e:?}"
                ),
            }
        }
        assert_eq!(fresh, 1, "round {round}: exactly one caller writes the run");
        ids.dedup();
        assert_eq!(
            ids.len(),
            1,
            "round {round}: every caller gets the same run"
        );
    }
    let rows = db.count(&format!(
        "SELECT count(*) FROM agents.agent_runs WHERE session_id = '{session}'::uuid"
    ));
    assert_eq!(
        rows,
        i64::try_from(ROUNDS).unwrap(),
        "one run per request id"
    );
    let events = db.count(&format!(
        "SELECT count(*) FROM agents.agent_run_events e JOIN agents.agent_runs r ON r.id = e.run_id \
         WHERE r.session_id = '{session}'::uuid"
    ));
    assert_eq!(
        events,
        i64::try_from(ROUNDS).unwrap(),
        "one admitted event per run"
    );
    store.end();
}
