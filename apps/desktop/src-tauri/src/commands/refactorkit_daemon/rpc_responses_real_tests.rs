use super::super::rpc_responses::PendingReply;
use super::{session_call, spawn_session, temp_workspace, Session};
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const TIMEOUT: Duration = Duration::from_secs(30);

struct Sources(PathBuf);

impl Drop for Sources {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
#[ignore = "requires the packaged RefactorKit daemon with parallelSavedIndexQueries"]
fn packaged_saved_index_replies_match_sequential_results_after_id_dispatch() {
    let sources = Sources(temp_workspace("parallel-index"));
    let source_root = &sources.0;
    let fixture = write_sources(source_root);
    let mut session = spawn_session("parallel-index-qualification", 1, source_root).unwrap();
    let capabilities =
        session_call(&mut session, "server.capabilities", json!({}), TIMEOUT).unwrap();
    assert!(capabilities["methods"]
        .as_array()
        .unwrap()
        .iter()
        .any(|method| {
            method["name"] == "intelligence.query"
                && method["features"]["parallelSavedIndexQueries"] == true
        }));
    let opened = session_call(
        &mut session,
        "project.open",
        json!({"root":source_root, "resolveDependencies":false}),
        TIMEOUT,
    )
    .unwrap();
    let large = query(&opened, "workspaceSymbols", "large", "background");
    let small = query(&opened, "documentSymbols", "small", "interactive");
    let ordinary_large =
        session_call(&mut session, "intelligence.query", large.clone(), TIMEOUT).unwrap();
    let ordinary_small =
        session_call(&mut session, "intelligence.query", small.clone(), TIMEOUT).unwrap();
    assert_eq!(ordinary_large["status"], "ready", "{ordinary_large}");
    assert!(ordinary_large["total"].as_u64().unwrap() >= 2_000);
    assert_eq!(ordinary_small["status"], "ready");
    assert_eq!(ordinary_small["total"], 2, "{ordinary_small}");

    let elapsed = qualify_pair(&mut session, large, small, &ordinary_large, &ordinary_small);
    eprintln!(
        "Verified {} saved symbols. Both replies routed correctly in {} ms.",
        ordinary_large["total"],
        elapsed.as_millis()
    );
    for (path, text) in fixture {
        assert_eq!(fs::read_to_string(source_root.join(path)).unwrap(), text);
    }
    assert!(!source_root.join("target").exists());
    assert!(!source_root.join(".refactorkit/transactions").exists());
}

fn qualify_pair(
    session: &mut Session,
    large: Value,
    small: Value,
    expected_large: &Value,
    expected_small: &Value,
) -> Duration {
    let started = Instant::now();
    let large = send_parallel_read(session, large);
    let small = send_parallel_read(session, small);
    let small_response = small.inbox.recv_timeout(TIMEOUT).unwrap().unwrap();
    let large_response = large.inbox.recv_timeout(TIMEOUT).unwrap().unwrap();
    assert_eq!(small_response["result"], *expected_small);
    assert_eq!(large_response["result"], *expected_large);
    let elapsed = started.elapsed();
    assert!(session_call(session, "server.version", json!({}), TIMEOUT).is_ok());
    elapsed
}

fn send_parallel_read(session: &mut Session, mut query: Value) -> PendingReply {
    session.next_id += 1;
    let id = session.next_id;
    let pending = session.responses.expect(id).unwrap();
    query["parallelIndexRead"] = json!(true);
    writeln!(
        session.stdin,
        "{}",
        json!({
            "jsonrpc":"2.0", "id":id, "method":"intelligence.query", "params":query,
        })
    )
    .unwrap();
    session.stdin.flush().unwrap();
    pending
}

fn query(opened: &Value, kind: &str, request_id: &str, priority: &str) -> Value {
    let mut request = json!({
        "expectedSnapshotHash":opened["snapshotHash"], "expectedIndexGeneration":opened["indexGeneration"],
        "languageId":"java", "requestId":request_id, "kind":kind,
        "sourceAuthority":{"kind":"saved-snapshot"}, "priority":priority, "limit":20
    });
    if kind == "documentSymbols" {
        request["path"] = json!("src/main/java/example/Small.java");
    }
    request
}

fn write_sources(root: &Path) -> Vec<(String, String)> {
    let folder = "src/main/java/example";
    fs::create_dir_all(root.join(folder)).unwrap();
    let mut files = vec![(
        format!("{folder}/Small.java"),
        "package example;\nclass Small { int value() { return 1; } }\n".to_string(),
    )];
    let methods: String = (0..100)
        .map(|number| format!("int method{number}() {{ return {number}; }}\n"))
        .collect();
    for index in 0..20 {
        files.push((
            format!("{folder}/Sample{index}.java"),
            format!("package example;\nclass Sample{index} {{\n{methods}}}\n",),
        ));
    }
    for (path, text) in &files {
        fs::write(root.join(path), text).unwrap();
    }
    files
}
