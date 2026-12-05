//! Native A-slice broker; G2 is feature-gated and Core currently advertises no formats.
#[path = "workspace_file_preview_g2.rs"]
pub(super) mod g2;
use super::workspace_file_link_fs as fs;
use serde::{Deserialize, Serialize};
#[cfg(feature = "workspace-preview-local-b")]
use sha2::{Digest, Sha256};
#[cfg(feature = "workspace-preview-local-b")]
use std::ffi::CString;
#[cfg(feature = "workspace-preview-local-b")]
use std::io::Read;
use std::io::Write;
#[cfg(feature = "workspace-preview-local-b")]
use std::os::fd::AsRawFd;
#[cfg(feature = "workspace-preview-local-b")]
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
#[cfg(feature = "workspace-preview-local-b")]
use std::os::unix::{
    ffi::OsStrExt,
    net::{UnixListener, UnixStream},
};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const PULSE: Duration = Duration::from_secs(2);
const WORK: Duration = Duration::from_secs(3);
const LEASE: Duration = Duration::from_secs(300);
static ACTIVE: AtomicBool = AtomicBool::new(false);
static QUARANTINED: AtomicBool = AtomicBool::new(false);
#[cfg(feature = "workspace-preview-local-b")]
const WORKER: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/preview-worker"));
#[cfg(feature = "workspace-preview-local-b")]
const SUPERVISOR: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/preview-supervisor"));
#[cfg(feature = "workspace-preview-local-b")]
const WORKER_SHA: &str = env!("HARA_PREVIEW_WORKER_SHA");
#[cfg(feature = "workspace-preview-local-b")]
const SUPERVISOR_SHA: &str = env!("HARA_PREVIEW_SUPERVISOR_SHA");
#[cfg(feature = "workspace-preview-local-b")]
const WORKER_CDHASH: &str = env!("HARA_PREVIEW_WORKER_CDHASH");
#[cfg(feature = "workspace-preview-local-b")]
const SUPERVISOR_CDHASH: &str = env!("HARA_PREVIEW_SUPERVISOR_CDHASH");
#[cfg(feature = "workspace-preview-local-b")]
extern "C" {
    fn workspace_preview_local_parent() -> libc::c_int;
    fn workspace_preview_local_path(
        path: *const libc::c_char,
        hash: *const libc::c_char,
    ) -> libc::c_int;
    fn workspace_preview_local_peer(
        fd: libc::c_int,
        pid: libc::c_int,
        hash: *const libc::c_char,
    ) -> libc::c_int;
}
#[cfg(feature = "workspace-preview-local-b")]
fn static_helper(path: &Path, full: &str, cdhash: &str) -> Option<()> {
    let name = CString::new(path.as_os_str().as_bytes()).ok()?;
    let hash = CString::new(cdhash).ok()?;
    let canonical = path.canonicalize().ok()?;
    let m = std::fs::symlink_metadata(path).ok()?;
    if canonical != path
        || !m.is_file()
        || m.nlink() != 1
        || m.uid() != unsafe { libc::geteuid() }
        || m.mode() & 0o7777 != 0o555
    {
        return None;
    }
    let mut file = std::fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path)
        .ok()?;
    let stamp = |m: &std::fs::Metadata| {
        (
            m.dev(),
            m.ino(),
            m.len(),
            m.mode(),
            m.uid(),
            m.nlink(),
            m.ctime(),
            m.ctime_nsec(),
            m.mtime(),
            m.mtime_nsec(),
        )
    };
    if stamp(&file.metadata().ok()?) != stamp(&m) || m.len() > 8 * 1024 * 1024 {
        return None;
    }
    let mut bytes = Vec::new();
    (&mut file)
        .take(8 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() as u64 != m.len()
        || sha(&bytes) != full
        || unsafe { workspace_preview_local_path(name.as_ptr(), hash.as_ptr()) } != 1
        || stamp(&file.metadata().ok()?) != stamp(&m)
        || stamp(&std::fs::symlink_metadata(path).ok()?) != stamp(&m)
    {
        return None;
    }
    Some(())
}

// One private post-exec socket per operation. The listener is short enough
// for Darwin sun_path even when TEMP or the snapshot directory is very long.
#[cfg(feature = "workspace-preview-local-b")]
struct PeerGate {
    dir: PathBuf,
    socket: PathBuf,
    listener: Option<UnixListener>,
    peer: Option<UnixStream>,
    ready: bool,
}
#[cfg(feature = "workspace-preview-local-b")]
impl PeerGate {
    fn bind() -> Option<Self> {
        let mut template = b"/private/tmp/hp3-desk-XXXXXX\0".to_vec();
        if unsafe { libc::mkdtemp(template.as_mut_ptr().cast()) }.is_null() {
            return None;
        }
        template.pop();
        let dir = PathBuf::from(std::ffi::OsStr::from_bytes(&template));
        let socket = dir.join("r");
        let mut gate = Self {
            dir,
            socket,
            listener: None,
            peer: None,
            ready: false,
        };
        let m = std::fs::symlink_metadata(&gate.dir).ok()?;
        if !m.is_dir()
            || m.uid() != unsafe { libc::geteuid() }
            || m.mode() & 0o7777 != 0o700
            || gate.dir.canonicalize().ok()? != gate.dir
        {
            return None;
        }
        let listener = UnixListener::bind(&gate.socket).ok()?;
        std::fs::set_permissions(&gate.socket, std::fs::Permissions::from_mode(0o600)).ok()?;
        listener.set_nonblocking(true).ok()?;
        gate.listener = Some(listener);
        Some(gate)
    }
    // False = not yet ready; None = invalid, never retry another peer.
    fn poll_ready(&mut self) -> Option<bool> {
        use std::io::ErrorKind;
        if self.ready {
            return Some(true);
        }
        if self.peer.is_none() {
            match self.listener.as_ref()?.accept() {
                Ok((peer, _)) => {
                    peer.set_nonblocking(true).ok()?;
                    self.peer = Some(peer);
                    self.listener = None;
                }
                Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::Interrupted) => {
                    return Some(false)
                }
                Err(_) => return None,
            }
        }
        let mut bytes = [0u8; 2];
        match self.peer.as_mut()?.read(&mut bytes) {
            Ok(1) if bytes[0] == b'R' => {
                self.ready = true;
                Some(true)
            }
            Ok(_) => None,
            Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::Interrupted) => {
                Some(false)
            }
            Err(_) => None,
        }
    }
    fn verified(&self, pid: u32, expected: &str) -> bool {
        let Some(peer) = self.peer.as_ref() else {
            return false;
        };
        if !self.ready || pid > i32::MAX as u32 {
            return false;
        }
        // The supervisor keeps its socket open until G. EOF or extra framing
        // before G is a failure. Authority comes from the kernel token, not R.
        let mut byte = 0u8;
        let n = unsafe {
            libc::recv(
                peer.as_raw_fd(),
                (&mut byte as *mut u8).cast(),
                1,
                libc::MSG_PEEK | libc::MSG_DONTWAIT,
            )
        };
        if n != -1 || std::io::Error::last_os_error().kind() != std::io::ErrorKind::WouldBlock {
            return false;
        }
        let Ok(hash) = CString::new(expected) else {
            return false;
        };
        unsafe {
            workspace_preview_local_peer(peer.as_raw_fd(), pid as libc::c_int, hash.as_ptr()) == 1
        }
    }
    fn close(&mut self) {
        self.peer = None;
        self.listener = None;
    }
}
#[cfg(feature = "workspace-preview-local-b")]
impl Drop for PeerGate {
    fn drop(&mut self) {
        self.close();
        let _ = std::fs::remove_file(&self.socket);
        let _ = std::fs::remove_dir(&self.dir);
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Format {
    Md,
    Csv,
}
impl Format {
    fn enabled(self) -> bool {
        if !cfg!(feature = "workspace-preview-local-b") {
            return false;
        }
        match self {
            Self::Md => cfg!(feature = "workspace-preview-md"),
            Self::Csv => cfg!(feature = "workspace-preview-csv"),
        }
    }
    fn label(self) -> &'static str {
        match self {
            Self::Md => "md",
            Self::Csv => "csv",
        }
    }
    fn input(self) -> u64 {
        match self {
            Self::Md => 1_000_000,
            Self::Csv => 5_000_000,
        }
    }
    #[cfg(feature = "workspace-preview-local-b")]
    fn output(self) -> usize {
        match self {
            Self::Md => 8 * 1024 * 1024,
            Self::Csv => 1024 * 1024,
        }
    }
}
#[derive(Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub(super) enum Content {
    Md {
        presentation: String,
        complete: bool,
        text: String,
    },
    Csv {
        rows: Vec<Vec<Cell>>,
        #[serde(rename = "shownRows")]
        shown_rows: usize,
        #[serde(rename = "shownColumns")]
        shown_columns: usize,
        #[serde(rename = "totalRows")]
        total_rows: usize,
        #[serde(rename = "moreRows")]
        more_rows: bool,
        #[serde(rename = "moreColumns")]
        more_columns: bool,
    },
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Cell {
    kind: String,
    display: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    clipped: Option<bool>,
}
#[cfg(feature = "workspace-preview-local-b")]
fn text_valid(s: &str, cap: usize) -> bool {
    s.len() <= cap
        && s.chars()
            .all(|c| !c.is_control() || matches!(c, '\n' | '\r' | '\t'))
}
#[cfg(feature = "workspace-preview-local-b")]
fn decode(raw: &[u8], format: Format) -> Option<Content> {
    if raw.is_empty() || raw.len() > format.output() {
        return None;
    }
    let content: Content = serde_json::from_slice(raw).ok()?;
    match (&content, format) {
        (
            Content::Md {
                presentation,
                complete,
                text,
            },
            Format::Md,
        ) if presentation == "plain" && *complete && text_valid(text, 1_000_000) => {}
        (
            Content::Csv {
                rows,
                shown_rows,
                shown_columns,
                total_rows,
                more_rows,
                more_columns,
            },
            Format::Csv,
        ) => {
            if *total_rows > 5_000_000
                || *shown_rows != rows.len()
                || *shown_rows != (*total_rows).min(200)
                || *more_rows != (*total_rows > 200)
                || *shown_columns > 50
                || (*total_rows == 0 && *more_columns)
            {
                return None;
            }
            let mut max = 0;
            for row in rows {
                if row.is_empty() || row.len() > 50 {
                    return None;
                }
                max = max.max(row.len());
                if row.iter().any(|c| {
                    c.kind != "text" || c.clipped == Some(false) || !text_valid(&c.display, 4096)
                }) {
                    return None;
                }
            }
            if max != *shown_columns {
                return None;
            }
        }
        _ => return None,
    }
    // Also rejects explicit null optional fields, duplicate keys, whitespace and alternate framing.
    (serde_json::to_vec(&content).ok()?.as_slice() == raw).then_some(content)
}

struct Slot;
impl Slot {
    fn take() -> Option<Self> {
        (!QUARANTINED.load(Ordering::SeqCst)
            && ACTIVE
                .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok())
        .then_some(Self)
    }
}
impl Drop for Slot {
    fn drop(&mut self) {
        ACTIVE.store(false, Ordering::SeqCst);
    }
}
#[cfg(feature = "workspace-preview-local-b")]
fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
struct Helpers {
    dir: PathBuf,
    supervisor: PathBuf,
    worker: PathBuf,
}
impl Helpers {
    #[cfg(feature = "workspace-preview-distribution-a")]
    fn stage(_private_dir: &Path) -> Option<Self> {
        // Packaging slice: distribution runtime admission remains closed
        // until the real Developer ID parent/peer path is independently reviewed.
        const _BUILD_ID: &str = env!("HARA_PREVIEW_DISTRIBUTION_BUILD_ID");
        None
    }
    #[cfg(feature = "workspace-preview-local-b")]
    fn stage(private_dir: &Path) -> Option<Self> {
        // The caller is native and supplies a newly allocated private directory, never renderer data.
        let metadata = std::fs::symlink_metadata(private_dir).ok()?;
        use std::os::unix::fs::MetadataExt;
        if !metadata.is_dir()
            || metadata.uid() != unsafe { libc::geteuid() }
            || metadata.mode() & 0o077 != 0
            || private_dir.canonicalize().ok()?.as_path() != private_dir
        {
            return None;
        }
        let dir = private_dir.join("preview-helpers");
        std::fs::create_dir(&dir).ok()?;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).ok()?;
        let s = Self {
            supervisor: dir.join("supervisor"),
            worker: dir.join("worker"),
            dir,
        };
        for (path, bytes, digest) in [
            (&s.supervisor, SUPERVISOR, SUPERVISOR_SHA),
            (&s.worker, WORKER, WORKER_SHA),
        ] {
            if sha(bytes) != digest {
                return None;
            }
            let mut f = std::fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o555)
                .open(path)
                .ok()?;
            f.write_all(bytes).ok()?;
            f.set_permissions(std::fs::Permissions::from_mode(0o555))
                .ok()?;
            f.sync_all().ok()?;
            drop(f);
            if sha(&std::fs::read(path).ok()?) != digest {
                return None;
            }
        }
        Some(s)
    }
}
impl Drop for Helpers {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.worker);
        let _ = std::fs::remove_file(&self.supervisor);
        let _ = std::fs::remove_dir(&self.dir);
    }
}
#[cfg(feature = "workspace-preview-local-b")]
fn nonblocking(fd: libc::c_int) -> bool {
    let flags = unsafe { libc::fcntl(fd, libc::F_GETFL) };
    flags >= 0 && unsafe { libc::fcntl(fd, libc::F_SETFL, flags | libc::O_NONBLOCK) } == 0
}
#[cfg(feature = "workspace-preview-distribution-a")]
fn parse(
    _helpers: &Helpers,
    _format: Format,
    _input: &[u8],
    _deadline: Instant,
    _cancelled: &AtomicBool,
    _still_current: impl Fn() -> bool,
) -> Option<Content> {
    None
}
#[cfg(feature = "workspace-preview-local-b")]
fn parse(
    helpers: &Helpers,
    format: Format,
    input: &[u8],
    deadline: Instant,
    cancelled: &AtomicBool,
    still_current: impl Fn() -> bool,
) -> Option<Content> {
    if input.len() as u64 > format.input()
        || !format.enabled()
        || cancelled.load(Ordering::SeqCst)
        || Instant::now() >= deadline
    {
        return None;
    }
    if unsafe { workspace_preview_local_parent() } != 1 {
        return None;
    }
    static_helper(&helpers.worker, WORKER_SHA, WORKER_CDHASH)?;
    static_helper(&helpers.supervisor, SUPERVISOR_SHA, SUPERVISOR_CDHASH)?;
    run_supervisor(
        helpers,
        format,
        input,
        deadline,
        cancelled,
        still_current,
        SUPERVISOR_CDHASH,
    )
}
#[cfg(feature = "workspace-preview-local-b")]
fn run_supervisor(
    helpers: &Helpers,
    format: Format,
    input: &[u8],
    deadline: Instant,
    cancelled: &AtomicBool,
    still_current: impl Fn() -> bool,
    supervisor_cdhash: &str,
) -> Option<Content> {
    let mut gate = PeerGate::bind()?;
    if cancelled.load(Ordering::SeqCst) || !still_current() || Instant::now() >= deadline {
        return None;
    }
    let mut child = Command::new(&helpers.supervisor)
        .arg(&helpers.worker)
        .arg(format.label())
        .arg(&gate.socket)
        .arg(WORKER_CDHASH)
        .current_dir(&helpers.dir)
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut stdin = child.stdin.take();
    let mut stdout = child.stdout.take();
    let mut out = Vec::new();
    let mut started = false;
    let mut wrote_go = false;
    let mut exit_seen = false;
    let result = (|| {
        if !nonblocking(stdin.as_ref()?.as_raw_fd()) || !nonblocking(stdout.as_ref()?.as_raw_fd()) {
            return None;
        }
        let mut sent = 0;
        let mut buf = [0u8; 8192];
        while Instant::now() < deadline && !cancelled.load(Ordering::SeqCst) && still_current() {
            let mut progressed = false;
            // Drain ready output without sleeping per chunk. Check the absolute
            // deadline and cancellation between every bounded read, including floods.
            while let Some(r) = stdout.as_mut() {
                if Instant::now() >= deadline || cancelled.load(Ordering::SeqCst) {
                    return None;
                }
                match r.read(&mut buf) {
                    Ok(0) => {
                        stdout = None;
                        progressed = true;
                        break;
                    }
                    Ok(n) if !started => {
                        if n != 1 || buf[0] != b'R' {
                            return None;
                        }
                        started = true;
                        progressed = true;
                        // The G control byte must be sent before consuming result bytes.
                        break;
                    }
                    Ok(n) => {
                        if !wrote_go || out.len() + n > format.output() {
                            return None;
                        }
                        out.extend_from_slice(&buf[..n]);
                        progressed = true;
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => break,
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => return None,
                }
            }
            if Instant::now() >= deadline || cancelled.load(Ordering::SeqCst) {
                return None;
            }
            if !wrote_go && !gate.poll_ready()? {
                // stdout R alone is not authority. Wait for actual post-exec UDS.
            } else if started {
                if let Some(w) = stdin.as_mut() {
                    if !wrote_go {
                        if let Some(_) = child.try_wait().ok()? {
                            exit_seen = true;
                            return None;
                        }
                        if stdout.is_none() || !gate.verified(child.id(), supervisor_cdhash) {
                            return None;
                        }
                        if let Some(_) = child.try_wait().ok()? {
                            exit_seen = true;
                            return None;
                        }
                        if cancelled.load(Ordering::SeqCst)
                            || !still_current()
                            || Instant::now() >= deadline
                        {
                            return None;
                        }
                    }
                    if cancelled.load(Ordering::SeqCst)
                        || !still_current()
                        || Instant::now() >= deadline
                    {
                        return None;
                    }
                    let data = if wrote_go { &input[sent..] } else { b"G" };
                    if data.is_empty() {
                        stdin = None;
                        progressed = true;
                    } else {
                        match w.write(data) {
                            Ok(n) if wrote_go && n > 0 => {
                                sent += n;
                                progressed = true;
                            }
                            Ok(1) if !wrote_go => {
                                wrote_go = true;
                                // The authenticated peer is retained up to the exact G write.
                                gate.close();
                                progressed = true;
                            }
                            Ok(_) => {}
                            Err(e)
                                if matches!(
                                    e.kind(),
                                    std::io::ErrorKind::WouldBlock
                                        | std::io::ErrorKind::Interrupted
                                ) => {}
                            Err(_) => return None,
                        }
                    }
                    if wrote_go && sent == input.len() {
                        stdin = None;
                        progressed = true;
                    }
                }
            }
            if let Some(status) = child.try_wait().ok()? {
                exit_seen = true;
                if !status.success() {
                    if wrote_go && status.code().is_none_or(|c| c == 74) {
                        QUARANTINED.store(true, Ordering::SeqCst);
                    }
                    return None;
                }
                if stdout.is_none() {
                    return (started
                        && wrote_go
                        && sent == input.len()
                        && Instant::now() < deadline)
                        .then(|| decode(&out, format))
                        .flatten();
                }
            }
            if !progressed {
                // Wait for readiness only when neither pipe made progress. A short
                // maximum poll interval preserves cancellation and nonblocking waitpid checks.
                let mut fds = [
                    libc::pollfd {
                        fd: stdout.as_ref().map_or(-1, AsRawFd::as_raw_fd),
                        events: libc::POLLIN,
                        revents: 0,
                    },
                    libc::pollfd {
                        fd: if wrote_go {
                            stdin.as_ref().map_or(-1, AsRawFd::as_raw_fd)
                        } else {
                            -1
                        },
                        events: libc::POLLOUT,
                        revents: 0,
                    },
                    libc::pollfd {
                        fd: if wrote_go || gate.ready {
                            -1
                        } else {
                            gate.peer
                                .as_ref()
                                .map(AsRawFd::as_raw_fd)
                                .or_else(|| gate.listener.as_ref().map(AsRawFd::as_raw_fd))
                                .unwrap_or(-1)
                        },
                        events: libc::POLLIN,
                        revents: 0,
                    },
                ];
                let ms = deadline
                    .saturating_duration_since(Instant::now())
                    .as_millis()
                    .clamp(1, 10) as libc::c_int;
                if unsafe { libc::poll(fds.as_mut_ptr(), fds.len() as libc::nfds_t, ms) } < 0
                    && std::io::Error::last_os_error().kind() != std::io::ErrorKind::Interrupted
                {
                    return None;
                }
            }
        }
        None
    })();
    drop(stdin);
    drop(stdout);
    if !exit_seen {
        // Supervisor handles TERM by killing/reaping the parser. Do not SIGKILL it and orphan the parser.
        unsafe {
            libc::kill(child.id() as libc::pid_t, libc::SIGTERM);
        }
        match child.wait() {
            Ok(status) if status.code().is_some_and(|c| c != 74) => {}
            Ok(_) if !wrote_go => {}
            _ => QUARANTINED.store(true, Ordering::SeqCst),
        }
    }
    out.fill(0);
    result.filter(|_| {
        !cancelled.load(Ordering::SeqCst) && still_current() && Instant::now() < deadline
    })
}

/// The native-only scope contains the already registered target and witness, never renderer values.
/// Native adapter must call Core issue/open/confirm and check for this very target, using its existing authenticated binding.
pub(super) struct Target {
    pub root: String,
    pub components: Vec<String>,
    pub format: Format,
    pub registered: fs::Witness,
}
impl Target {
    fn observe(&self, deadline: Instant) -> Option<fs::Witness> {
        if !self.format.enabled()
            || !self
                .components
                .last()?
                .to_ascii_lowercase()
                .ends_with(&format!(".{}", self.format.label()))
        {
            return None;
        }
        let w = fs::preview_inspect(&self.root, &self.components, self.format.input(), deadline)?;
        (w == self.registered).then_some(w)
    }
}
/// Only the native consent implementation can yield this non-serializable value.
struct Consent;
async fn confirm_in_window(
    window: &tauri::WebviewWindow,
    name: String,
    locale: &str,
    operation: std::sync::Arc<g2::Operation>,
) -> Option<Consent> {
    use objc2_app_kit::{NSAlert, NSAlertSecondButtonReturn};
    use objc2_foundation::NSString;
    let _slot = super::workspace_file_links::ConfirmationSlot::enter()?;
    let (title, cancel, preview) = match locale {
        "zh-Hant" => ("在 Hara 中預覽這個檔案？", "取消", "預覽"),
        "zh-Hans" => ("在 Hara 中预览此文件？", "取消", "预览"),
        _ => ("Preview this file in Hara?", "Cancel", "Preview"),
    };
    let (send, recv) = std::sync::mpsc::sync_channel(1);
    let current = window.clone();
    window
        .run_on_main_thread(move || {
            let accepted = objc2::MainThreadMarker::new().is_some_and(|main| {
                if operation.cancelled.load(Ordering::SeqCst)
                    || !current.is_focused().unwrap_or(false)
                {
                    return false;
                }
                let alert = NSAlert::new(main);
                alert.setMessageText(&NSString::from_str(title));
                alert.setInformativeText(&NSString::from_str(&name));
                alert
                    .addButtonWithTitle(&NSString::from_str(cancel))
                    .setKeyEquivalent(&NSString::from_str("\r"));
                alert
                    .addButtonWithTitle(&NSString::from_str(preview))
                    .setKeyEquivalent(&NSString::from_str(""));
                use objc2::rc::Retained;
                let modal = alert.window();
                operation
                    .modal
                    .store(Retained::as_ptr(&modal) as usize, Ordering::SeqCst);
                let accepted = !operation.cancelled.load(Ordering::SeqCst)
                    && alert.runModal() == NSAlertSecondButtonReturn;
                operation.modal.store(0, Ordering::SeqCst);
                accepted && !operation.cancelled.load(Ordering::SeqCst)
            });
            let _ = send.send(accepted);
        })
        .ok()?;
    tauri::async_runtime::spawn_blocking(move || recv.recv().ok())
        .await
        .ok()
        .flatten()
        .filter(|v| *v)
        .map(|_| Consent)
}

/// Checked native lease: expiry is not extended by a late reply. Check returns true only for
/// the authenticated, current binding and witness; failures clear and close without re-opening.
struct Lease {
    confirmed: Instant,
    last: Instant,
    deadline: Instant,
    closed: bool,
}
impl Lease {
    fn new(at: Instant) -> Self {
        Self {
            confirmed: at,
            last: at,
            deadline: at + LEASE,
            closed: false,
        }
    }
    fn next_deadline(&self) -> Instant {
        (self.last + PULSE).min(self.deadline)
    }
    fn accept(&mut self, sent: Instant, received: Instant, ok: bool) -> bool {
        if self.closed
            || !ok
            || sent < self.confirmed
            || sent < self.last
            || received < sent
            || received >= self.next_deadline()
        {
            self.closed = true;
            return false;
        }
        // Conservative anchor: response latency cannot extend the next 2 s boundary.
        self.last = sent;
        true
    }
    fn displayed(&self, now: Instant) -> bool {
        !self.closed && now < self.next_deadline()
    }
}
/// Native polling owns no preview DTO; clearing the current UI and thumbnail is the sole callback.
/// The transport must implement a deadline-aware check. No retry or renewal after a failure.
fn watch(
    mut lease: Lease,
    cancelled: &AtomicBool,
    check: impl Fn(Instant, &AtomicBool) -> bool + Sync,
    clear: impl FnOnce(),
) {
    let mut clear = Some(clear);
    while !cancelled.load(Ordering::SeqCst) && lease.displayed(Instant::now()) {
        // Start with spare time for the network round-trip, never wait beyond the last success + 2s.
        let due = (lease.last + Duration::from_secs(1)).min(lease.next_deadline());
        while Instant::now() < due && !cancelled.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(10));
        }
        if cancelled.load(Ordering::SeqCst) || !lease.displayed(Instant::now()) {
            break;
        }
        // Reserve a short propagation margin rather than begin clearing at the hard
        // two-second boundary. A slow check cannot extend that boundary.
        let deadline = lease.next_deadline() - Duration::from_millis(100);
        let stop_check = AtomicBool::new(false);
        let sent = Instant::now();
        let ok = std::thread::scope(|scope| {
            let (send, recv) = std::sync::mpsc::sync_channel(1);
            let check = &check;
            let stop_check = &stop_check;
            scope.spawn(move || {
                let _ = send.send(check(deadline, stop_check));
            });
            loop {
                if cancelled.load(Ordering::SeqCst) || Instant::now() >= deadline {
                    // Clear immediately even if an underlying request is still unwinding.
                    stop_check.store(true, Ordering::SeqCst);
                    if let Some(clear) = clear.take() {
                        clear();
                    }
                    break false;
                }
                match recv.recv_timeout(
                    deadline
                        .saturating_duration_since(Instant::now())
                        .min(Duration::from_millis(10)),
                ) {
                    Ok(value) => break value && Instant::now() < deadline,
                    Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
                    Err(_) => break false,
                }
            }
        });
        if !lease.accept(sent, Instant::now(), ok) {
            break;
        }
    }
    if let Some(clear) = clear {
        clear();
    }
}

/// All authority functions must be supplied by the authenticated native adapter. The operation
/// is not exposed to Tauri IPC; the current Core advertises no format. This allows the same
/// witness/consent/parse sequencing to be exercised against its private registry in fixtures.
#[cfg(feature = "workspace-preview-local-b")]
fn open_approved(
    target: &Target,
    _consent: Consent,
    helpers: &Helpers,
    cancelled: &AtomicBool,
    authorize_open: impl FnMut(&fs::Witness) -> bool,
    confirm_return: impl FnMut(&fs::Witness) -> bool,
) -> Option<(Content, Lease)> {
    let _slot = Slot::take()?;
    open_approved_until(
        target,
        _consent,
        helpers,
        cancelled,
        Instant::now() + WORK,
        || true,
        authorize_open,
        confirm_return,
    )
}
fn open_approved_until(
    target: &Target,
    _consent: Consent,
    helpers: &Helpers,
    cancelled: &AtomicBool,
    deadline: Instant,
    still_current: impl Fn() -> bool,
    mut authorize_open: impl FnMut(&fs::Witness) -> bool,
    mut confirm_return: impl FnMut(&fs::Witness) -> bool,
) -> Option<(Content, Lease)> {
    let observed = target.observe(deadline)?;
    if cancelled.load(Ordering::SeqCst) || !authorize_open(&observed) || Instant::now() >= deadline
    {
        return None;
    }
    let mut bytes = fs::preview_read(
        &target.root,
        &target.components,
        &observed,
        target.format.input(),
        deadline,
    )?;
    let parsed = parse(
        helpers,
        target.format,
        &bytes,
        deadline,
        cancelled,
        &still_current,
    );
    bytes.fill(0);
    let parsed = parsed?;
    let after = target.observe(deadline)?;
    if after != observed || cancelled.load(Ordering::SeqCst) {
        return None;
    }
    // Conservatively start the lease before the final authority round trip, not after another disk read.
    let lease = Lease::new(Instant::now());
    if !confirm_return(&after)
        || cancelled.load(Ordering::SeqCst)
        || Instant::now() >= deadline
        || target.observe(deadline)? != after
        || cancelled.load(Ordering::SeqCst)
        || !lease.displayed(Instant::now())
    {
        return None;
    }
    Some((parsed, lease))
}

#[cfg(all(test, feature = "workspace-preview-local-b"))]
mod tests {
    use super::*;
    #[test]
    fn strict_output_and_deadline() {
        let md = br#"{"kind":"md","presentation":"plain","complete":true,"text":"fixture"}"#;
        assert!(decode(md, Format::Md).is_some());
        assert!(decode(md, Format::Csv).is_none());
        assert!(decode(
            br#"{"kind":"md","presentation":"plain","complete":true,"text":"fixture","path":"x"}"#,
            Format::Md
        )
        .is_none());
        assert!(decode(br#"{"kind":"md","presentation":"plain","complete":true,"text":"fixture","text":"other"}"#,Format::Md).is_none());
        let at = Instant::now();
        let mut lease = Lease::new(at);
        assert!(lease.accept(
            at + Duration::from_millis(1000),
            at + Duration::from_millis(1999),
            true
        ));
        assert_eq!(lease.next_deadline(), at + Duration::from_millis(3000));
        assert!(!lease.accept(
            at + Duration::from_millis(2500),
            at + Duration::from_millis(3000),
            true
        ));
        assert!(!lease.displayed(at + Duration::from_millis(3001)));
        assert!(!lease.accept(
            at + Duration::from_millis(3001),
            at + Duration::from_millis(3001),
            true
        ));
        let mut lease = Lease::new(at);
        assert!(!lease.accept(
            at + Duration::from_millis(10),
            at + Duration::from_millis(20),
            false
        ));
        assert!(!lease.displayed(at + Duration::from_millis(21)));
    }
    #[test]
    fn native_poll_deadline_clears_even_if_check_is_still_running() {
        let at = Instant::now() - Duration::from_millis(1750);
        let lease = Lease::new(at);
        let cancel = AtomicBool::new(false);
        let stopped = AtomicBool::new(false);
        let cleared = std::sync::Mutex::new(None);
        watch(
            lease,
            &cancel,
            |_, stop| {
                while !stop.load(Ordering::SeqCst) {
                    std::thread::sleep(Duration::from_millis(5));
                }
                stopped.store(true, Ordering::SeqCst);
                // Simulate cancellation unwinding after clear, then returning an obsolete success.
                std::thread::sleep(Duration::from_millis(120));
                true
            },
            || {
                *cleared.lock().unwrap() = Some(Instant::now());
            },
        );
        assert!(stopped.load(Ordering::SeqCst));
        let cleared = cleared.into_inner().unwrap().unwrap();
        assert!(cleared >= at + PULSE - Duration::from_millis(100) && cleared < at + PULSE);
        assert!(Instant::now() >= cleared + Duration::from_millis(100));
    }
    #[test]
    fn actual_parent_stdout_and_token_gate_no_go_on_mismatch() {
        let root = PathBuf::from(
            std::env::var_os("HARA_PREVIEW_TEST_ROOT").expect("one-use fixture root"),
        )
        .canonicalize()
        .unwrap();
        assert!(root
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("hara-preview-desk-a-"));
        let dir = root.join("peer-negative");
        std::fs::create_dir(&dir).unwrap();
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700)).unwrap();
        let _slot = Slot::take().expect("isolated test slot");
        let helpers = Helpers::stage(&dir).expect("signed bytes");
        // The synthetic fixture is deliberately only a readiness protocol
        // participant, not a parser. It records a byte only if parent sends it.
        let source = dir.join("fixture.c");
        std::fs::write(
            &source,
            r#"
#include <unistd.h>
#include <fcntl.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <stddef.h>
#include <stdio.h>
#include <string.h>
int main(int argc,char **argv) {
 if(argc!=5)return 1;
 int s=-1;
#ifdef CONNECT
 struct sockaddr_un a={0};a.sun_family=AF_UNIX;size_t n=strlen(argv[3]);
 if(n>=sizeof(a.sun_path))return 1;
 a.sun_len=(unsigned char)(offsetof(struct sockaddr_un,sun_path)+n+1);
 memcpy(a.sun_path,argv[3],n+1);
 s=socket(AF_UNIX,SOCK_STREAM,0);
 if(s<0||connect(s,(struct sockaddr*)&a,a.sun_len)||write(s,"R",1)!=1)return 1;
#endif
 int ready=open("fixture-ready",O_WRONLY|O_CREAT|O_EXCL,0600);if(ready<0)return 1;close(ready);
 if(write(1,"R",1)!=1)return 1;
 char c;
 if(read(0,&c,1)==1) {
   int fd=open("fixture-got-byte",O_WRONLY|O_CREAT|O_EXCL,0600);
   if(fd>=0){write(fd,&c,1);close(fd);}
 }
 if(s>=0)close(s);
 return 1;
}
"#,
        )
        .unwrap();
        let cancel = AtomicBool::new(false);
        for connect in [false, true] {
            std::fs::remove_file(&helpers.supervisor).unwrap();
            let mut clang = Command::new("/usr/bin/clang");
            if connect {
                clang.arg("-DCONNECT");
            }
            assert!(clang
                .arg(&source)
                .arg("-o")
                .arg(&helpers.supervisor)
                .status()
                .unwrap()
                .success());
            assert!(Command::new("/usr/bin/codesign")
                .args(["--force", "--sign", "-", "--options", "runtime"])
                .arg(&helpers.supervisor)
                .status()
                .unwrap()
                .success());
            std::fs::set_permissions(&helpers.supervisor, std::fs::Permissions::from_mode(0o555))
                .unwrap();
            let pin = Command::new(concat!(env!("OUT_DIR"), "/preview-pin-tool"))
                .arg(&helpers.supervisor)
                .output()
                .unwrap();
            assert!(pin.status.success());
            let own = String::from_utf8(pin.stdout).unwrap();
            let expected = if connect {
                SUPERVISOR_CDHASH
            } else {
                own.trim()
            };
            assert!(run_supervisor(
                &helpers,
                Format::Md,
                b"synthetic",
                Instant::now() + Duration::from_millis(1500),
                &cancel,
                || true,
                expected
            )
            .is_none());
            assert!(
                helpers.dir.join("fixture-ready").exists(),
                "fixture reached stdout R"
            );
            assert!(
                !helpers.dir.join("fixture-got-byte").exists(),
                "zero G/content"
            );
            std::fs::remove_file(helpers.dir.join("fixture-ready")).unwrap();
        }
        // Genuine signed peer has the correct token/hash, but a read-only
        // operation fence retracts authority as soon as the C fixture is ready.
        let pin = Command::new(concat!(env!("OUT_DIR"), "/preview-pin-tool"))
            .arg(&helpers.supervisor)
            .output()
            .unwrap();
        let own = String::from_utf8(pin.stdout).unwrap();
        assert!(run_supervisor(
            &helpers,
            Format::Md,
            b"synthetic",
            Instant::now() + Duration::from_secs(2),
            &cancel,
            || !helpers.dir.join("fixture-ready").exists(),
            own.trim()
        )
        .is_none());
        assert!(helpers.dir.join("fixture-ready").exists());
        assert!(!helpers.dir.join("fixture-got-byte").exists());
        std::fs::remove_file(helpers.dir.join("fixture-ready")).unwrap();
    }
    #[test]
    fn signed_helper_near_md_limit_drains_escaped_output_within_budget() {
        if !Format::Md.enabled() {
            return;
        }
        let root = PathBuf::from(
            std::env::var_os("HARA_PREVIEW_TEST_ROOT").expect("one-use fixture root"),
        );
        assert!(root
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("hara-preview-desk-a-"));
        let root = root.canonicalize().unwrap();
        let private = root.join("throughput");
        std::fs::create_dir(&private).unwrap();
        std::fs::set_permissions(&private, std::fs::Permissions::from_mode(0o700)).unwrap();
        let _slot = Slot::take().expect("isolated test slot");
        let helpers = Helpers::stage(&private).expect("signed bytes");
        // Every byte must be JSON-escaped; the result is ~2 MB. No sensitive contents.
        let original = "\"\\".repeat(499_500);
        assert_eq!(original.len(), 999_000);
        let start = Instant::now();
        let parsed = parse(
            &helpers,
            Format::Md,
            original.as_bytes(),
            start + WORK,
            &AtomicBool::new(false),
            || true,
        )
        .expect("near-cap escaped MD");
        let elapsed = start.elapsed();
        assert!(matches!(parsed, Content::Md { text, .. } if text == original));
        assert!(elapsed < WORK);
        println!(
            "near_cap_md input_bytes=999000 elapsed_ms={}",
            elapsed.as_millis()
        );
    }
    #[test]
    fn pinned_signed_helpers_and_exact_broker_fixture() {
        // Only an explicit one-use fixture home may be supplied. Never use ~/.hara.
        let root = PathBuf::from(
            std::env::var_os("HARA_PREVIEW_TEST_ROOT").expect("one-use fixture root"),
        );
        assert!(root
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("hara-preview-desk-a-"));
        let root = root.canonicalize().unwrap();
        let dir = root.join("Docs");
        std::fs::create_dir(&dir).unwrap();
        let md_path = dir.join("Sample.md");
        std::fs::write(&md_path, b"# fixture\n").unwrap();
        let csv_path = dir.join("Sample.csv");
        std::fs::write(&csv_path, b"name,value\nfixture,12\n").unwrap();
        let unicode = dir.join("caf\u{e9}.md");
        std::fs::write(&unicode, b"fixture unicode").unwrap();
        let deadline = || Instant::now() + WORK;
        let root_str = root.to_str().unwrap();
        let path = |x: &str, y: &str| vec![x.into(), y.into()];
        let good = path("Docs", "Sample.md");
        // Cold/warm case and decomposed variants must never be accepted.
        assert!(
            fs::preview_inspect(root_str, &path("docs", "sample.md"), 1_000_000, deadline())
                .is_none()
        );
        let witness =
            fs::preview_inspect(root_str, &good, 1_000_000, deadline()).expect("exact name");
        assert!(
            fs::preview_inspect(root_str, &path("Docs", "sample.md"), 1_000_000, deadline())
                .is_none()
        );
        assert!(
            fs::preview_inspect(root_str, &path("docs", "Sample.md"), 1_000_000, deadline())
                .is_none()
        );
        // Use the name returned by directory enumeration, then verify both access orders.
        // If the filesystem cannot return a reliable exact name, neither spelling may be admitted.
        let unicode_name = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .find(|n| n == "caf\u{e9}.md" || n == "cafe\u{301}.md")
            .unwrap();
        let variant = if unicode_name == "caf\u{e9}.md" {
            "cafe\u{301}.md"
        } else {
            "caf\u{e9}.md"
        };
        assert!(
            fs::preview_inspect(root_str, &path("Docs", variant), 1_000_000, deadline()).is_none()
        );
        let _ = fs::preview_inspect(
            root_str,
            &path("Docs", &unicode_name),
            1_000_000,
            deadline(),
        );
        assert!(
            fs::preview_inspect(root_str, &path("Docs", variant), 1_000_000, deadline()).is_none()
        );
        let second = dir.join("na\u{ef}ve.md");
        std::fs::write(second, b"fixture").unwrap();
        let name2 = std::fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .find(|n| n == "na\u{ef}ve.md" || n == "nai\u{308}ve.md")
            .unwrap();
        let variant2 = if name2 == "na\u{ef}ve.md" {
            "nai\u{308}ve.md"
        } else {
            "na\u{ef}ve.md"
        };
        let _ = fs::preview_inspect(root_str, &path("Docs", &name2), 1_000_000, deadline());
        assert!(
            fs::preview_inspect(root_str, &path("Docs", variant2), 1_000_000, deadline()).is_none()
        );
        let helpers = Helpers::stage(&root).expect("signed bytes");
        for binary in [&helpers.supervisor, &helpers.worker] {
            assert!(Command::new("/usr/bin/codesign")
                .args(["--verify", "--strict"])
                .arg(binary)
                .status()
                .unwrap()
                .success());
        }
        let target = Target {
            root: root_str.into(),
            components: good,
            format: Format::Md,
            registered: witness,
        };
        let cancel = AtomicBool::new(false);
        if Format::Md.enabled() {
            let (data, lease) =
                open_approved(&target, Consent, &helpers, &cancel, |_| true, |_| true)
                    .expect("fixture open");
            assert!(matches!(data,Content::Md{text,..} if text=="# fixture\n"));
            assert!(lease.displayed(Instant::now()));
        }
        if Format::Csv.enabled() {
            let components = path("Docs", "Sample.csv");
            let registered =
                fs::preview_inspect(root_str, &components, 5_000_000, deadline()).unwrap();
            let target = Target {
                root: root_str.into(),
                components,
                format: Format::Csv,
                registered,
            };
            assert!(matches!(
                open_approved(&target, Consent, &helpers, &cancel, |_| true, |_| true)
                    .unwrap()
                    .0,
                Content::Csv { total_rows: 2, .. }
            ));
        }
        std::fs::write(&md_path, b"changed").unwrap();
        assert!(target.observe(deadline()).is_none());
        assert!(
            fs::preview_inspect(root_str, &path("Docs", "Sample.csv"), 1, deadline()).is_none()
        );
    }
}

#[cfg(all(test, feature = "workspace-preview-distribution-a"))]
mod distribution_closed_tests {
    use super::*;
    #[test]
    fn distribution_packaging_does_not_enable_preview() {
        assert!(!Format::Md.enabled() && !Format::Csv.enabled());
        assert!(Helpers::stage(Path::new("/not-a-real-preview-root")).is_none());
        assert_eq!(env!("HARA_PREVIEW_DISTRIBUTION_BUILD_ID").len(), 32);
    }
}
