//! G2 native-only preview adapter. P2 owns authentication and the currently
//! selected WebView binding. Production Core still advertises no preview formats.
use super::*;
use crate::workspace_file_links::{current_view, disk, Binding, ViewBinding, MAIN_VIEW};
use serde_json::json;
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc, Mutex,
};

const PROTOCOL: &str = "workspace.file-preview.native.v1";
const MAX_REFS: usize = 96;
const EVENT_TIMEOUT: Duration = Duration::from_millis(1500);

fn format_id(id: &str, prefix: &str) -> Option<Format> {
    for f in [Format::Md, Format::Csv] {
        let prefix = format!("{prefix}1_{}_", f.label());
        if f.enabled()
            && id.strip_prefix(&prefix).is_some_and(|s| {
                s.len() == 32
                    && s.bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
            })
        {
            return Some(f);
        }
    }
    None
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Hello {
    protocol: String,
    formats: Vec<String>,
    revision: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Plan {
    root: String,
    root_label: String,
    components: Vec<String>,
    format: String,
    volume_id: String,
    root_device: String,
    root_inode: String,
}

fn label_ok(label: &str) -> bool {
    !label.is_empty() && label.len() <= 320 && !label.chars().any(|c| c.is_control()
        || matches!(c, '/' | '\\' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}'))
}

fn dialog_body(plan: &Plan, f: Format) -> Option<String> {
    if !label_ok(&plan.root_label)
        || Path::new(&plan.root).file_name()?.to_str()? != plan.root_label
        || !Path::new(&plan.root).is_absolute()
        || plan.format != f.label()
        || plan.components.is_empty()
        || plan.components.len() > 64
        || plan.components.iter().any(|c| !fs::component(c))
        || !plan
            .components
            .last()?
            .to_ascii_lowercase()
            .ends_with(&format!(".{}", f.label()))
    {
        return None;
    }
    Some(format!(
        "{}\n{}\n{}",
        plan.root_label,
        plan.components.join("/"),
        match f {
            Format::Md => "Markdown (.md)",
            Format::Csv => "CSV (.csv)",
        }
    ))
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Reference {
    reference_id: String,
    format: String,
    name: String,
    bytes: u64,
}
struct Registered {
    reference: Reference,
    target: Target,
    dialog: String,
    expires: Instant,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Issued {
    preview_id: String,
    ticket_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Ack {
    state: String,
    preview_id: String,
    revision: u64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Ended {
    state: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Event {
    kind: String,
    revision: u64,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Ready {
    state: &'static str,
    preview_id: String,
    content: Content,
}

struct Inner {
    formats: Vec<String>,
    revision: u64,
    refs: Vec<Registered>,
    operation: Option<Arc<Operation>>,
    unusable: bool,
}
pub(crate) struct State {
    inner: Mutex<Inner>,
    registering: AtomicBool,
}
impl State {
    pub(crate) async fn hello(native: &Binding, id: &str) -> Self {
        let supported: Vec<_> = [Format::Md, Format::Csv]
            .into_iter()
            .filter(|f| f.enabled())
            .map(|f| f.label())
            .collect();
        let hello: Option<Hello> = native
            .preview_post(
                "hello",
                json!({
                    "bindingId":id,"protocol":PROTOCOL,"supportedFormats":supported,
                }),
                Instant::now() + Duration::from_secs(2),
            )
            .await;
        let formats = hello
            .filter(|h| {
                h.protocol == PROTOCOL
                    && h.revision == 0
                    && h.formats.len() <= 2
                    && h.formats.iter().enumerate().all(|(i, f)| {
                        supported.contains(&f.as_str()) && !h.formats[..i].contains(f)
                    })
            })
            .map(|h| h.formats)
            .unwrap_or_default();
        Self {
            inner: Mutex::new(Inner {
                formats,
                revision: 0,
                refs: Vec::new(),
                operation: None,
                unusable: false,
            }),
            registering: AtomicBool::new(false),
        }
    }
    pub(crate) fn formats(&self) -> Vec<String> {
        self.inner
            .lock()
            .ok()
            .filter(|s| !s.unusable)
            .map(|s| s.formats.clone())
            .unwrap_or_default()
    }
    pub(crate) fn retire(&self) {
        let op = self.inner.lock().ok().and_then(|mut s| {
            s.unusable = true;
            s.refs.clear();
            s.operation.clone()
        });
        if let Some(op) = op {
            op.stop();
        }
    }
    fn valid(&self, op: &Arc<Operation>) -> bool {
        !op.cancelled.load(Ordering::SeqCst)
            && self.inner.lock().is_ok_and(|s| {
                !s.unusable
                    && s.revision == op.revision
                    && s.operation.as_ref().is_some_and(|x| Arc::ptr_eq(x, op))
            })
    }
    fn done(&self, op: &Arc<Operation>) {
        if op.work_done.load(Ordering::SeqCst) && op.events_done.load(Ordering::SeqCst) {
            if let Ok(mut s) = self.inner.lock() {
                if s.operation.as_ref().is_some_and(|x| Arc::ptr_eq(x, op)) {
                    s.operation = None;
                }
            }
        }
    }
    fn event(&self, op: &Arc<Operation>, event: Option<Event>) -> bool {
        let result = self
            .inner
            .lock()
            .ok()
            .map(|mut s| {
                if !s.operation.as_ref().is_some_and(|x| Arc::ptr_eq(x, op)) || s.unusable {
                    return false;
                }
                match event {
                    Some(e) if e.kind == "heartbeat" && e.revision == s.revision => true,
                    Some(e)
                        if e.kind == "invalidated"
                            && e.revision > s.revision
                            && e.revision <= 9_007_199_254_740_991 =>
                    {
                        s.revision = e.revision;
                        s.refs.clear();
                        false
                    }
                    _ => {
                        s.unusable = true;
                        s.refs.clear();
                        false
                    }
                }
            })
            .unwrap_or(false);
        if !result {
            op.stop();
        }
        result
    }
}

struct Registration<'a>(&'a AtomicBool);
impl Drop for Registration<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

async fn register(view: &Arc<ViewBinding>, id: &str) -> Option<Reference> {
    let format = format_id(id, "prf")?;
    if !current_view(view) {
        return None;
    }
    let state = &view.preview;
    state
        .registering
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .ok()?;
    let _guard = Registration(&state.registering);
    let at = Instant::now();
    let revision = {
        let mut s = state.inner.lock().ok()?;
        if s.unusable || !s.formats.iter().any(|f| f == format.label()) {
            return None;
        }
        s.refs.retain(|r| at < r.expires);
        if let Some(r) = s.refs.iter().find(|r| r.reference.reference_id == id) {
            return Some(r.reference.clone());
        }
        if s.refs.len() >= MAX_REFS || s.operation.is_some() {
            return None;
        }
        s.revision
    };
    let plan: Plan = view
        .native
        .preview_post(
            "prepare",
            json!({"bindingId":view.id,"referenceId":id}),
            at + WORK,
        )
        .await?;
    let result =
        async {
            let dialog = dialog_body(&plan, format)?;
            let root = plan.root.clone();
            let comps = plan.components.clone();
            let witness =
                disk(move |deadline| fs::preview_inspect(&root, &comps, format.input(), deadline))
                    .await?;
            if !witness.matches_root(&plan.volume_id, &plan.root_device, &plan.root_inode)
                || !current_view(view)
            {
                return None;
            }
            let bytes = witness.size();
            let reference:Reference=view.native.preview_post("register",json!({
            "bindingId":view.id,"referenceId":id,"observed":&witness,"exactNativeNames":true
        }),at+WORK).await?;
            if reference.reference_id != id
                || reference.format != plan.format
                || reference.name != *plan.components.last()?
                || reference.bytes != bytes
                || !current_view(view)
            {
                return None;
            }
            let target = Target {
                root: plan.root,
                components: plan.components,
                format,
                registered: witness,
            };
            let mut s = state.inner.lock().ok()?;
            if s.unusable
                || s.revision != revision
                || s.operation.is_some()
                || Instant::now() >= at + WORK
                || s.refs.len() >= MAX_REFS
            {
                return None;
            }
            s.refs.push(Registered {
                reference: reference.clone(),
                target,
                dialog,
                expires: at + LEASE,
            });
            Some(reference)
        }
        .await;
    if result.is_none() {
        let _: Option<Ended> = view
            .native
            .preview_post(
                "discard",
                json!({"bindingId":view.id,"referenceId":id}),
                Instant::now() + Duration::from_millis(500),
            )
            .await;
    }
    result
}

pub(super) struct Operation {
    pub(super) cancelled: AtomicBool,
    pub(super) modal: Arc<AtomicUsize>,
    revision: u64,
    reference_id: String,
    preview_id: Mutex<Option<String>>,
    work_done: AtomicBool,
    events_done: AtomicBool,
    clear: Box<dyn Fn(&Operation) + Send + Sync>,
}
impl Operation {
    fn stop(&self) {
        if !self.cancelled.swap(true, Ordering::SeqCst) {
            (self.clear)(self);
        }
    }
}
fn current(view: &Arc<ViewBinding>, op: &Arc<Operation>) -> bool {
    current_view(view) && view.preview.valid(op)
}
fn begin(
    view: &Arc<ViewBinding>,
    id: &str,
    clear: impl Fn(&Operation) + Send + Sync + 'static,
) -> Option<(Arc<Operation>, Registered)> {
    if !current_view(view) || format_id(id, "prf").is_none() {
        return None;
    }
    let mut s = view.preview.inner.lock().ok()?;
    if s.unusable || s.operation.is_some() || view.preview.registering.load(Ordering::SeqCst) {
        return None;
    }
    let n = s
        .refs
        .iter()
        .position(|r| r.reference.reference_id == id && Instant::now() < r.expires)?;
    let reference = s.refs.remove(n);
    let op = Arc::new(Operation {
        cancelled: AtomicBool::new(false),
        modal: Arc::new(AtomicUsize::new(0)),
        revision: s.revision,
        reference_id: id.into(),
        preview_id: Mutex::new(None),
        work_done: AtomicBool::new(false),
        events_done: AtomicBool::new(false),
        clear: Box::new(clear),
    });
    s.operation = Some(op.clone());
    drop(s);
    let event_view = view.clone();
    let event_op = op.clone();
    if std::thread::Builder::new()
        .name("hara-preview-events".into())
        .spawn(move || {
            while current(&event_view, &event_op) {
                let event = tauri::async_runtime::block_on(event_view.native.preview_post(
                    "events",
                    json!({"bindingId":event_view.id,"after":event_op.revision}),
                    Instant::now() + EVENT_TIMEOUT,
                ));
                // Even a final in-flight request consumes the Core cursor; do not begin another
                // operation until this request has settled and its result has been accounted for.
                if !event_view.preview.event(&event_op, event) {
                    break;
                }
            }
            event_op.stop();
            event_op.events_done.store(true, Ordering::SeqCst);
            event_view.preview.done(&event_op);
        })
        .is_err()
    {
        op.stop();
        op.events_done.store(true, Ordering::SeqCst);
        op.work_done.store(true, Ordering::SeqCst);
        view.preview.done(&op);
        return None;
    }
    Some((op, reference))
}
fn ack(
    view: &Arc<ViewBinding>,
    op: &Arc<Operation>,
    action: &'static str,
    state: &str,
    preview: &str,
    ticket: Option<&str>,
    observed: &fs::Witness,
    deadline: Instant,
) -> bool {
    if !current(view, op) || Instant::now() >= deadline {
        return false;
    }
    let mut body = json!({"bindingId":view.id,"previewId":preview,"observed":observed,"exactNativeNames":true});
    if let Some(ticket) = ticket {
        body["ticketId"] = ticket.into();
    }
    let result: Option<Ack> =
        tauri::async_runtime::block_on(view.native.preview_post(action, body, deadline));
    ack_matches(result, state, preview, op.revision)
        && Instant::now() < deadline
        && current(view, op)
}

fn ack_matches(result: Option<Ack>, state: &str, id: &str, revision: u64) -> bool {
    result.is_some_and(|a| a.state == state && a.preview_id == id && a.revision == revision)
}
struct PrivateDir(PathBuf);
impl PrivateDir {
    fn new() -> Option<Self> {
        let base = std::env::temp_dir().canonicalize().ok()?;
        use std::os::unix::ffi::OsStrExt;
        let mut template = base
            .join("hara-preview-g2-XXXXXX")
            .as_os_str()
            .as_bytes()
            .to_vec();
        if template.contains(&0) {
            return None;
        }
        template.push(0);
        if unsafe { libc::mkdtemp(template.as_mut_ptr().cast()) }.is_null() {
            return None;
        }
        template.pop();
        Some(Self(PathBuf::from(std::ffi::OsStr::from_bytes(&template))))
    }
}
impl Drop for PrivateDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir(&self.0);
    }
}

fn clean(view: &Arc<ViewBinding>, op: &Arc<Operation>) {
    op.stop();
    let id = op.preview_id.lock().ok().and_then(|s| s.clone());
    let (action, body) = match id {
        Some(id) => ("close", json!({"bindingId":view.id,"previewId":id})),
        None => (
            "discard",
            json!({"bindingId":view.id,"referenceId":op.reference_id}),
        ),
    };
    if current_view(view) {
        let ended: Option<Ended> = tauri::async_runtime::block_on(view.native.preview_post(
            action,
            body,
            Instant::now() + Duration::from_millis(500),
        ));
        let expected = if action == "close" {
            "closed"
        } else {
            "discarded"
        };
        // An unknown cleanup cannot be retried. Close the local view of preview authority.
        if !ended.is_some_and(|a| a.state == expected) {
            view.preview.retire();
        }
    }
    op.work_done.store(true, Ordering::SeqCst);
    view.preview.done(op);
}
async fn open_confirmed(
    view: Arc<ViewBinding>,
    op: Arc<Operation>,
    registered: Registered,
    consent: Consent,
) -> Option<Ready> {
    // One absolute work deadline starts before issue (including helper stage and final witness).
    let deadline = Instant::now() + WORK;
    // Across even a replacement binding, a stalled prior worker keeps the one
    // native slot until its issue/stage/read/check/cleanup actually unwinds.
    let Some(slot) = Slot::take() else {
        op.stop();
        let v = view.clone();
        let o = op.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || clean(&v, &o)).await;
        return None;
    };
    let worker_view = view.clone();
    let worker_op = op.clone();
    let (send, recv) = std::sync::mpsc::sync_channel(1);
    if std::thread::Builder::new()
        .name("hara-preview-work".into())
        .spawn(move || {
            let _slot = slot;
            let v = &worker_view;
            let o = &worker_op;
            let success = objc2::rc::autoreleasepool(|_| {
                if !current(v, o) || Instant::now() >= registered.expires {
                    return None;
                }
                let issued: Issued = tauri::async_runtime::block_on(v.native.preview_post(
                    "issue",
                    json!({"bindingId":v.id,"referenceId":registered.reference.reference_id}),
                    deadline,
                ))?;
                if format_id(&issued.preview_id, "prv") != Some(registered.target.format)
                    || format_id(&issued.ticket_id, "prt") != Some(registered.target.format)
                {
                    return None;
                }
                *o.preview_id.lock().ok()? = Some(issued.preview_id.clone());
                if !current(v, o) || Instant::now() >= deadline {
                    return None;
                }
                let dir = PrivateDir::new()?;
                let helpers = Helpers::stage(&dir.0)?;
                let (content, lease) = open_approved_until(
                    &registered.target,
                    consent,
                    &helpers,
                    &o.cancelled,
                    deadline,
                    || current(v, o),
                    |w| {
                        ack(
                            v,
                            o,
                            "open",
                            "opened",
                            &issued.preview_id,
                            Some(&issued.ticket_id),
                            w,
                            deadline,
                        )
                    },
                    |w| {
                        ack(
                            v,
                            o,
                            "return",
                            "display",
                            &issued.preview_id,
                            Some(&issued.ticket_id),
                            w,
                            deadline,
                        )
                    },
                )?;
                if !current(v, o) || Instant::now() >= deadline || !lease.displayed(Instant::now())
                {
                    return None;
                }
                send.send(Ready {
                    state: "ready",
                    preview_id: issued.preview_id.clone(),
                    content,
                })
                .ok()?;
                // After delivery the dedicated watchdog starts checks by the sent-time anchor
                // and calls stop before waiting for a stalled disk/network operation to unwind.
                watch(
                    lease,
                    &o.cancelled,
                    |due, stop| {
                        if stop.load(Ordering::SeqCst) || !current(v, o) {
                            return false;
                        }
                        let Some(w) =
                            objc2::rc::autoreleasepool(|_| registered.target.observe(due))
                        else {
                            return false;
                        };
                        !stop.load(Ordering::SeqCst)
                            && ack(v, o, "check", "current", &issued.preview_id, None, &w, due)
                    },
                    || o.stop(),
                );
                Some(())
            });
            if success.is_none() {
                o.stop();
            }
            clean(v, o);
        })
        .is_err()
    {
        op.stop();
        op.work_done.store(true, Ordering::SeqCst);
        view.preview.done(&op);
        return None;
    }
    let ready = tauri::async_runtime::spawn_blocking(move || {
        recv.recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .ok()
    })
    .await
    .ok()
    .flatten();
    // Last native handoff compares the same view/operation/revision, not a cached ack.
    if ready.is_some() && Instant::now() < deadline && current(&view, &op) {
        ready
    } else {
        op.stop();
        None
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Request {
    Register { id: String },
    Open { id: String, locale: Option<String> },
    Close { id: String },
    Cancel { id: String },
}
#[derive(Serialize)]
#[serde(untagged)]
pub(crate) enum Reply {
    Reference(Reference),
    Ready(Ready),
}

#[tauri::command]
pub(crate) async fn workspace_file_preview(
    window: tauri::WebviewWindow,
    request: Request,
) -> Option<Reply> {
    use tauri::{Emitter, Manager};
    if window.label() != "main"
        || !crate::workspace_file_links::allowed(&window.config().identifier)
    {
        return None;
    }
    let view = MAIN_VIEW.lock().ok()?.clone()?;
    if !current_view(&view) {
        return None;
    }
    match request {
        Request::Register { id } => register(&view, &id).await.map(Reply::Reference),
        Request::Open { id, locale } => {
            let event_window = window.clone();
            let binding = view.id.clone();
            let (op, registered) = begin(&view, &id, move |op| {
                let _ = event_window.emit_to(
                    "main",
                    "workspace-file-preview-invalidated",
                    json!({"bindingId":binding,"referenceId":op.reference_id}),
                );
                let modal = op.modal.load(Ordering::SeqCst);
                let modal_owner = op.modal.clone();
                if modal != 0 {
                    // Only abort our own still-modal alert, never another AppKit dialog.
                    let _ = event_window.run_on_main_thread(move || {
                        use objc2::rc::Retained;
                        if modal_owner.load(Ordering::SeqCst) != modal {
                            return;
                        }
                        if let Some(main) = objc2::MainThreadMarker::new() {
                            let app = objc2_app_kit::NSApplication::sharedApplication(main);
                            if app
                                .modalWindow()
                                .is_some_and(|w| Retained::as_ptr(&w) as usize == modal)
                            {
                                app.abortModal();
                            }
                        }
                    });
                }
            })?;
            let consent = confirm_in_window(
                &window,
                registered.dialog.clone(),
                locale.as_deref().unwrap_or("en"),
                op.clone(),
            )
            .await;
            if let Some(consent) = consent.filter(|_| current(&view, &op)) {
                open_confirmed(view, op, registered, consent)
                    .await
                    .map(Reply::Ready)
            } else {
                op.stop();
                let v = view.clone();
                let o = op.clone();
                let _ = tauri::async_runtime::spawn_blocking(move || clean(&v, &o)).await;
                None
            }
        }
        Request::Close { id } => {
            let op = view.preview.inner.lock().ok()?.operation.clone();
            if let Some(op) = op {
                if format_id(&id, "prv").is_some()
                    && op
                        .preview_id
                        .lock()
                        .ok()
                        .is_some_and(|p| p.as_deref() == Some(id.as_str()))
                {
                    op.stop();
                }
            }
            None
        }
        Request::Cancel { id } => {
            cancel_reference(&view, &id).await;
            None
        }
    }
}

async fn cancel_reference(view: &Arc<ViewBinding>, id: &str) -> Option<()> {
    if format_id(id, "prf").is_none() {
        return None;
    }
    let (op, discard) = {
        let mut state = view.preview.inner.lock().ok()?;
        let op = state
            .operation
            .as_ref()
            .filter(|op| op.reference_id == id)
            .cloned();
        let before = state.refs.len();
        state.refs.retain(|r| r.reference.reference_id != id);
        (op, state.refs.len() != before)
    };
    if let Some(op) = op {
        op.stop();
    } else if discard {
        // Cancel arriving before begin consumes the pending registered reference.
        let _: Option<Ended> = view
            .native
            .preview_post(
                "discard",
                json!({"bindingId":view.id,"referenceId":id}),
                Instant::now() + Duration::from_millis(500),
            )
            .await;
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace_file_links::{activate_view, forget, remember, spawn_core, Identity};
    use std::io::{BufRead, BufReader};
    use std::sync::mpsc;

    #[test]
    fn target_dialog_uses_only_verified_names_and_fixed_format() {
        for bad in [
            "",
            "a/b",
            "back\\slash",
            "line\nbreak",
            "a\u{2065}b",
            "a\u{2066}b",
            "a\u{200b}b",
        ] {
            assert!(!label_ok(bad));
        }
        let mut plan = Plan {
            root: "/private/tmp/Approved".into(),
            root_label: "Approved".into(),
            components: vec!["notes".into(), "readme.md".into()],
            format: "md".into(),
            volume_id: "fixture".into(),
            root_device: "1".into(),
            root_inode: "2".into(),
        };
        assert_eq!(
            dialog_body(&plan, Format::Md).as_deref(),
            Some("Approved\nnotes/readme.md\nMarkdown (.md)")
        );
        plan.root_label = "Different".into();
        assert!(dialog_body(&plan, Format::Md).is_none());
        plan.root_label = "Approved".into();
        plan.components[0] = "..".into();
        assert!(dialog_body(&plan, Format::Md).is_none());
    }

    #[test]
    fn every_authority_ack_requires_exact_revision_and_id() {
        for state in ["opened", "display", "current"] {
            let make = |rev, id: &str| {
                Some(Ack {
                    state: state.into(),
                    preview_id: id.into(),
                    revision: rev,
                })
            };
            assert!(ack_matches(make(7, "prv"), state, "prv", 7));
            assert!(!ack_matches(make(6, "prv"), state, "prv", 7));
            assert!(!ack_matches(make(8, "prv"), state, "prv", 7));
            assert!(!ack_matches(make(7, "different"), state, "prv", 7));
            assert!(!ack_matches(None, state, "prv", 7));
        }
    }

    struct ChildGuard(std::process::Child);
    impl Drop for ChildGuard {
        fn drop(&mut self) {
            if self.0.try_wait().ok().flatten().is_none() {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
    }
    #[test]
    #[ignore = "requires isolated Core 3794c6b, private data and both preview features"]
    fn real_core_g2_native_full_round_trip_and_revoke() {
        let fixture = PathBuf::from(std::env::var_os("HARA_PREVIEW_G2_FIXTURE").expect("fixture"));
        assert_eq!(fixture.parent(), Some(Path::new("/private/tmp")));
        assert!(fixture
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("hara-preview-g2-pair-"));
        assert_eq!(
            fixture.join("home").as_os_str(),
            std::env::var_os("HOME").unwrap()
        );
        assert!(fixture.join("private-fixture.marker").is_file());
        let desk = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let core = PathBuf::from(std::env::var_os("HARA_PREVIEW_G2_CORE").unwrap());
        let root = fixture.join("core");
        let (child, pipe) = spawn_core(true, || {
            let mut command = Command::new(std::env::var_os("HARA_PREVIEW_G2_NODE").unwrap());
            command
                .arg(desk.join("test/fixtures/desk-file-preview-g2-core.mjs"))
                .arg(&core)
                .arg(desk)
                .arg(&root)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::inherit());
            command
        })
        .unwrap();
        let mut child = ChildGuard(child);
        let mut input = child.0.stdin.take().unwrap();
        let (tx, rx) = mpsc::channel();
        let stdout = child.0.stdout.take().unwrap();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if let Ok(value) = serde_json::from_str::<serde_json::Value>(&line) {
                    let _ = tx.send(value);
                }
            }
        });
        let next = || {
            rx.recv_timeout(Duration::from_secs(15))
                .expect("private Core response")
        };
        let mut send = |body: serde_json::Value| {
            writeln!(input, "{body}").unwrap();
            input.flush().unwrap();
        };
        assert_eq!(next(), json!({"ready":true}));
        let (discovery, pid) = crate::workspace_discovery_at(&root).unwrap();
        assert_eq!(pid, child.0.id());
        let identity =
            Identity::checked(&root, pid, &discovery.instance_id, discovery.port).unwrap();
        let binding = pipe
            .and_then(|offer| offer.matched(identity.clone()))
            .expect("real FD3 binding");
        tauri::async_runtime::block_on(async {
            assert!(binding.confirms_status().await);
            remember(binding).unwrap();
            let id = activate_view().await.expect("P2 bind + preview hello");
            let view = MAIN_VIEW.lock().unwrap().clone().unwrap();
            let formats = view.preview.formats();
            assert_eq!(formats, ["md", "csv"]);
            send(json!({"action":"start","bindingId":id,"formats":formats}));
            let refs = next();
            let candidates = refs["previewCandidates"]
                .as_array()
                .expect("negotiated candidates");
            let candidate = |format: &str| {
                candidates.iter().find(|r| r["format"] == format).unwrap()["referenceId"]
                    .as_str()
                    .unwrap()
                    .to_owned()
            };
            let md = candidate("md");
            let csv = candidate("csv");
            let md_ref = register(&view, &md)
                .await
                .expect("real MD metadata/register");
            assert_eq!(md_ref.name, "readme.md");
            assert_eq!(
                register(&view, &md).await.unwrap().reference_id,
                md_ref.reference_id
            );
            let csv_ref = register(&view, &csv)
                .await
                .expect("real CSV metadata/register");
            assert_eq!(csv_ref.name, "table.csv");
            send(json!({"action":"counts"}));
            let idle = next();
            assert_eq!(idle["counts"]["hello"], 1);
            assert_eq!(idle["counts"]["register"], 2);
            assert!(idle["counts"]["events"].is_null(), "no idle waiter");
            // Consent is a non-serializable test-only value; AppKit dialog and WKWebView
            // paint timing are separately gated by G4.
            let (tx, rx) = mpsc::channel();
            let (op, registered) = begin(&view, &md, move |_| {
                let _ = tx.send(Instant::now());
            })
            .unwrap();
            assert_eq!(
                registered.dialog,
                "approved\nnotes/readme.md\nMarkdown (.md)"
            );
            let ready = open_confirmed(view.clone(), op.clone(), registered, Consent)
                .await
                .expect("native MD ready");
            assert!(
                matches!(ready.content,Content::Md{text,..} if text.contains("private fixture body on line two"))
            );
            // The single global worker slot remains held across display and
            // checking, not just parsing. A replacement binding cannot pile up.
            assert!(Slot::take().is_none());
            std::thread::sleep(Duration::from_millis(1300));
            assert!(current(&view, &op));
            send(json!({"action":"counts"}));
            let md_counts = next();
            assert_eq!(md_counts["counts"]["issue"], 1);
            assert_eq!(md_counts["counts"]["open"], 1);
            assert_eq!(md_counts["counts"]["return"], 1);
            assert!(md_counts["counts"]["check"].as_u64().unwrap_or(0) >= 1);
            op.stop();
            assert!(rx.recv_timeout(Duration::from_secs(1)).is_ok());
            for _ in 0..200 {
                if view.preview.inner.lock().unwrap().operation.is_none() {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            assert!(view.preview.inner.lock().unwrap().operation.is_none());
            send(json!({"action":"counts"}));
            let closed = next();
            assert_eq!(closed["counts"]["close"], 1);
            std::thread::sleep(Duration::from_millis(1100));
            send(json!({"action":"counts"}));
            assert_eq!(next(), closed, "idle after close");
            send(json!({"action":"references"}));
            let refreshed = next();
            let another = refreshed["previewCandidates"]
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c["format"] == "md")
                .unwrap()["referenceId"]
                .as_str()
                .unwrap()
                .to_owned();
            assert_ne!(another, md);
            assert!(register(&view, &another).await.is_some());
            cancel_reference(&view, &another).await.unwrap();
            assert!(
                begin(&view, &another, |_| {}).is_none(),
                "cancel before begin consumes the registered reference"
            );
            let (tx, rx) = mpsc::channel();
            let (op, registered) = begin(&view, &csv, move |_| {
                let _ = tx.send(Instant::now());
            })
            .unwrap();
            assert_eq!(registered.dialog, "approved\nnotes/table.csv\nCSV (.csv)");
            let ready = open_confirmed(view.clone(), op.clone(), registered, Consent)
                .await
                .expect("native CSV ready");
            assert!(matches!(ready.content, Content::Csv { total_rows: 2, .. }));
            let revoked = Instant::now();
            send(json!({"action":"revoke"}));
            assert_eq!(next(), json!({"revoked":true}));
            let cleared = rx
                .recv_timeout(Duration::from_millis(1900))
                .expect("native clear callback");
            assert!(cleared.duration_since(revoked) < PULSE);
            assert!(!current(&view, &op));
            assert!(begin(&view, &csv, |_| {}).is_none(), "no revival");
            forget(&identity);
        });
        send(json!({"action":"stop"}));
        for _ in 0..200 {
            if let Some(exit) = child.0.try_wait().unwrap() {
                assert!(exit.success());
                return;
            }
            std::thread::sleep(Duration::from_millis(25));
        }
        panic!("fixture failed to exit");
    }
}
