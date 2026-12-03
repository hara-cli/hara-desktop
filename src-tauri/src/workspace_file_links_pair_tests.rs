use super::*;
use std::io::{BufRead, BufReader, Write};
use std::process::{ChildStdin, Stdio};

struct Core(Child);
impl Drop for Core {
    fn drop(&mut self) {
        if self.0.try_wait().ok().flatten().is_none() {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

fn next(receiver: &std::sync::mpsc::Receiver<serde_json::Value>) -> serde_json::Value {
    receiver
        .recv_timeout(Duration::from_secs(9))
        .expect("private Core fixture response")
}
fn send(input: &mut ChildStdin, message: serde_json::Value) {
    writeln!(input, "{message}").expect("private Core fixture request");
    input.flush().unwrap();
}

#[test]
#[ignore = "requires the exact isolated Core and loopback fixture"]
fn paired_real_core_authorizes_revokes_and_denies_outside() {
    let fixture =
        std::path::PathBuf::from(std::env::var_os("HARA_FILE_LINKS_PAIR_FIXTURE").unwrap());
    assert_eq!(fixture.parent(), Some(Path::new("/private/tmp")));
    assert!(fixture
        .file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.starts_with("hara-desk-p2-open.")));
    assert!(fixture.join("private-fixture.marker").is_file());
    assert!(fixture.join("home").as_os_str() == std::env::var_os("HOME").unwrap());
    let case_root = fixture
        .join("state")
        .join(format!("run-{}", std::process::id()));
    std::fs::create_dir(&case_root).unwrap();
    let root = case_root.join("core");
    let node = std::env::var_os("HARA_FILE_LINKS_PAIR_NODE").unwrap();
    let desk = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let (child, pipe) = spawn_core(true, || {
        let mut command = Command::new(&node);
        command
            .arg("--experimental-transform-types")
            .arg("--import")
            .arg(fixture.join("core-source-loader.mjs"))
            .arg(desk.join("test/fixtures/desk-file-links-core.mjs"))
            .arg(fixture.join("core-source"))
            .arg(desk)
            .arg(&root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::inherit());
        command
    })
    .unwrap();
    let mut child = Core(child);
    let mut input = child.0.stdin.take().unwrap();
    let output = child.0.stdout.take().unwrap();
    let (sender, receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(output).lines().map_while(Result::ok) {
            if let Ok(value) = serde_json::from_str(&line) {
                let _ = sender.send(value);
            }
        }
    });
    assert_eq!(next(&receiver), serde_json::json!({ "ready": true }));
    let (discovery, pid) = super::super::workspace_discovery_at(&root).unwrap();
    assert_eq!(pid, child.0.id());
    let identity = Identity::checked(&root, pid, &discovery.instance_id, discovery.port).unwrap();
    let binding = pipe
        .and_then(|offer| offer.matched(identity.clone()))
        .expect("the actual fd3 offer");

    tauri::async_runtime::block_on(async {
        assert!(binding.confirms_status().await);
        remember(binding).unwrap();
        let id = activate_view().await.expect("native-only one-shot binding");
        let view = MAIN_VIEW.lock().unwrap().clone().unwrap();
        send(
            &mut input,
            serde_json::json!({ "action": "start", "bindingId": id }),
        );
        let refs = next(&receiver);
        let refs = refs["references"].as_array().unwrap();
        assert_eq!(refs.len(), 3);
        let id_for = |index: usize| refs[index]["referenceId"].as_str().unwrap().to_owned();

        let link = ViewBinding::register(&view, id_for(0))
            .await
            .expect("approved actual file");
        assert_eq!(link.components, ["notes", "readme.md"]);
        assert!(
            ViewBinding::register(&view, id_for(1)).await.is_none(),
            "symlink"
        );
        assert!(
            ViewBinding::register(&view, id_for(2)).await.is_none(),
            "out of grant"
        );
        let pending = view.take_link(&link.link_id).unwrap();
        let output = ViewBinding::open_confirmed(&view, pending)
            .await
            .expect("confirmed opening");
        assert_eq!(output.first_line, 1);
        assert!(output.text.contains("private fixture body on line two"));
        assert!(view.take_link(&link.link_id).is_none(), "replay");

        for field in ["root", "leafInode"] {
            send(&mut input, serde_json::json!({ "action": "references" }));
            let refs = next(&receiver);
            let reference = refs["references"][0]["referenceId"].as_str().unwrap();
            let link = ViewBinding::register(&view, reference.into())
                .await
                .unwrap();
            let mut pending = view.take_link(&link.link_id).unwrap();
            // Keep Core's authentic reply and filesystem unchanged. Simulate drift
            // between that reply and the originally registered Desk observation.
            if field == "root" {
                pending.root.push_str("-different");
            } else {
                let mut observed = serde_json::to_value(&pending.observed).unwrap();
                observed[field] = "0".into();
                pending.observed = serde_json::from_value(observed).unwrap();
            }
            assert!(
                ViewBinding::open_confirmed(&view, pending).await.is_none(),
                "cross-stage {field} mismatch"
            );
        }

        send(&mut input, serde_json::json!({ "action": "references" }));
        let again = next(&receiver);
        let again = again["references"][0]["referenceId"]
            .as_str()
            .unwrap()
            .to_owned();
        let link = ViewBinding::register(&view, again).await.unwrap();
        send(&mut input, serde_json::json!({ "action": "revoke" }));
        assert_eq!(next(&receiver), serde_json::json!({ "revoked": true }));
        assert!(
            ViewBinding::open_confirmed(&view, view.take_link(&link.link_id).unwrap())
                .await
                .is_none(),
            "revocation"
        );
        forget(&identity);
    });
    send(&mut input, serde_json::json!({ "action": "stop" }));
    let deadline = Instant::now() + Duration::from_secs(4);
    while Instant::now() < deadline {
        if let Some(exit) = child.0.try_wait().unwrap() {
            assert!(exit.success());
            return;
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    panic!("private Core fixture did not exit");
}
