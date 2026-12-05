//! Private credential bootstrap and one-time native file-link transport.
use std::fs;
use std::io;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::{fs::MetadataExt, process::CommandExt};
use std::path::Path;
use std::process::{Child, Command};
use std::sync::{Arc, Mutex};

use super::workspace_file_link_fs as file;
use std::time::{Duration, Instant};
use tauri::Manager;

const PROTOCOL: &str = "workspace.file-links.native.v1";
const STATUS_PATH: &str = "/workspace-file-links/native-v1/status";
const MAX_FRAME: usize = 1024;
const CHILD_FD: libc::c_int = 3;
const OFFER_TIMEOUT: Duration = Duration::from_secs(20);
const STATUS_TIMEOUT: Duration = Duration::from_secs(2);

// Enable only once the reviewed Core ticket transport and Desk consumer are paired.
pub(crate) const ROLLOUT_ENABLED: bool = cfg!(feature = "workspace-file-links-p2");

pub(crate) fn allowed(identifier: &str) -> bool {
    ROLLOUT_ENABLED
        && !cfg!(debug_assertions)
        && identifier == "com.nanhara.hara"
        && super::workspace_entry_selection(
            identifier,
            std::env::var("HARA_DESKTOP_LEGACY_ENTRY").ok().as_deref(),
        ) == Ok("workspace")
        && !super::LOCAL_CANDIDATE_ISOLATION.load(std::sync::atomic::Ordering::SeqCst)
}

struct LaunchPipe {
    read: OwnedFd,
    write: OwnedFd,
    // Hold any originally allocated fd 3 through spawn so Command cannot reuse it internally.
    _source_slots: [Option<OwnedFd>; 2],
}

fn above_child_fd(fd: OwnedFd) -> Option<(OwnedFd, Option<OwnedFd>)> {
    if fd.as_raw_fd() > CHILD_FD {
        return Some((fd, None));
    }
    // Keep the originals distinct from the destination of the child dup2.
    let raw = unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_DUPFD_CLOEXEC, CHILD_FD + 1) };
    (raw >= 0).then(|| (unsafe { OwnedFd::from_raw_fd(raw) }, Some(fd)))
}

impl LaunchPipe {
    fn attach(command: &mut Command) -> Option<Self> {
        // Darwin exposes pipe2 on macOS 27. Older versions require a non-atomic pipe+fcntl sequence;
        // leave this optional feature off there to avoid inheriting a credential reader in another exec.
        type Pipe2 = unsafe extern "C" fn(*mut libc::c_int, libc::c_int) -> libc::c_int;
        let symbol = unsafe { libc::dlsym(libc::RTLD_DEFAULT, c"pipe2".as_ptr()) };
        if symbol.is_null() {
            return None;
        }
        let pipe2: Pipe2 = unsafe { std::mem::transmute(symbol) };
        let mut pair = [-1; 2];
        if unsafe { pipe2(pair.as_mut_ptr(), libc::O_CLOEXEC | libc::O_NONBLOCK) } != 0 {
            return None;
        }
        let read = unsafe { OwnedFd::from_raw_fd(pair[0]) };
        let write = unsafe { OwnedFd::from_raw_fd(pair[1]) };
        let (read, kept_reader) = above_child_fd(read)?;
        let (write, kept_writer) = above_child_fd(write)?;
        let pipe = Self {
            read,
            write,
            _source_slots: [kept_reader, kept_writer],
        };
        let reader = pipe.read.as_raw_fd();
        let writer = pipe.write.as_raw_fd();
        // Only raw, async-signal-safe calls run after fork. The parent owns both fds through spawn.
        unsafe {
            command.pre_exec(move || {
                libc::close(reader);
                if libc::dup2(writer, CHILD_FD) == -1 {
                    // Abort before exec so Core cannot mistake a reused fd 3 for the pipe.
                    return Err(io::Error::last_os_error());
                }
                libc::close(writer);
                Ok(())
            });
        }
        Some(pipe)
    }

    fn into_reader(self, deadline: Instant) -> PendingOffer {
        PendingOffer {
            read: self.read,
            deadline,
        }
    }
}

pub(crate) fn spawn_core(
    enabled: bool,
    mut workspace_command: impl FnMut() -> Command,
) -> io::Result<(Child, Option<PendingOffer>)> {
    let mut command = workspace_command();
    if enabled {
        if let Some(pipe) = LaunchPipe::attach(&mut command) {
            command.args(["--file-links-native-fd", "3"]);
            if let Ok(child) = command.spawn() {
                return Ok((
                    child,
                    Some(pipe.into_reader(Instant::now() + OFFER_TIMEOUT)),
                ));
            }
            // The failed spawn never executed Core. Retry once with a fresh command.
            drop(command);
            drop(pipe);
            command = workspace_command();
        }
    }
    command.spawn().map(|child| (child, None))
}

pub(crate) struct PendingOffer {
    read: OwnedFd,
    deadline: Instant,
}

impl PendingOffer {
    fn read_frame(&self) -> Option<Vec<u8>> {
        let mut frame = Vec::with_capacity(256);
        let mut buffer = [0_u8; 256];
        loop {
            let remaining = self.deadline.checked_duration_since(Instant::now())?;
            let timeout = remaining.as_millis().clamp(1, i32::MAX as u128) as i32;
            let mut interest = libc::pollfd {
                fd: self.read.as_raw_fd(),
                events: libc::POLLIN,
                revents: 0,
            };
            let ready = unsafe { libc::poll(&mut interest, 1, timeout) };
            if ready <= 0 {
                if ready < 0 && io::Error::last_os_error().kind() == io::ErrorKind::Interrupted {
                    continue;
                }
                return None;
            }
            let bytes =
                unsafe { libc::read(interest.fd, buffer.as_mut_ptr().cast(), buffer.len()) };
            if bytes < 0
                && matches!(
                    io::Error::last_os_error().kind(),
                    io::ErrorKind::Interrupted | io::ErrorKind::WouldBlock
                )
            {
                continue;
            }
            if Instant::now() >= self.deadline
                || bytes <= 0
                || frame.len() + bytes as usize > MAX_FRAME
            {
                return None;
            }
            let chunk = &buffer[..bytes as usize];
            if let Some(newline) = chunk.iter().position(|&byte| byte == b'\n') {
                if newline + 1 != chunk.len() {
                    return None;
                }
                frame.extend_from_slice(&chunk[..newline]);
                return Some(frame);
            }
            frame.extend_from_slice(chunk);
        }
    }

    pub(crate) fn matched(self, expected: Identity) -> Option<Binding> {
        Binding::from_frame(&self.read_frame()?, expected)
    }
}

#[derive(Clone, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Identity {
    protocol: String,
    instance_id: String,
    pid: u32,
    port: u16,
    root_device: String,
    root_inode: String,
}

impl Identity {
    pub(crate) fn checked(root: &Path, pid: u32, instance_id: &str, port: u16) -> Option<Self> {
        super::checked_workspace_dev_directory(root).ok()?;
        let info = fs::symlink_metadata(root).ok()?;
        if pid <= 1
            || port == 0
            || info.ino() == 0
            || !info.is_dir()
            || info.uid() != unsafe { libc::geteuid() }
            || info.mode() & 0o077 != 0
            || !valid_instance(instance_id)
        {
            return None;
        }
        Some(Self {
            protocol: PROTOCOL.into(),
            instance_id: instance_id.into(),
            pid,
            port,
            root_device: info.dev().to_string(),
            root_inode: info.ino().to_string(),
        })
    }
}

fn valid_instance(value: &str) -> bool {
    value.len() == 36
        && value.bytes().enumerate().all(|(i, byte)| match i {
            8 | 13 | 18 | 23 => byte == b'-',
            _ => byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte),
        })
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Offer {
    protocol: String,
    instance_id: String,
    pid: u32,
    port: u16,
    root_device: String,
    root_inode: String,
    credential: String,
}

pub(crate) struct Binding {
    identity: Identity,
    credential: String,
}

impl Binding {
    fn from_frame(bytes: &[u8], expected: Identity) -> Option<Self> {
        if bytes.len() >= MAX_FRAME || !bytes.is_ascii() {
            return None;
        }
        let offer: Offer = serde_json::from_slice(bytes).ok()?;
        let actual = Identity {
            protocol: offer.protocol,
            instance_id: offer.instance_id,
            pid: offer.pid,
            port: offer.port,
            root_device: offer.root_device,
            root_inode: offer.root_inode,
        };
        if actual != expected
            || !offer.credential.strip_prefix("wfl1.").is_some_and(|value| {
                value.len() == 64
                    && value
                        .bytes()
                        .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
            })
        {
            return None;
        }
        Some(Self {
            identity: actual,
            credential: offer.credential,
        })
    }

    pub(crate) async fn confirms_status(&self) -> bool {
        self.status()
            .await
            .is_some_and(|status| status == self.identity)
    }

    async fn status(&self) -> Option<Identity> {
        use reqwest::header::{HeaderValue, AUTHORIZATION, CACHE_CONTROL};
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .http1_only()
            .timeout(STATUS_TIMEOUT)
            .build()
            .ok()?;
        let mut authorization =
            HeaderValue::from_str(&format!("HaraFileLink {}", self.credential)).ok()?;
        authorization.set_sensitive(true);
        let mut response = client
            .get(format!(
                "http://127.0.0.1:{}{STATUS_PATH}",
                self.identity.port
            ))
            .header(AUTHORIZATION, authorization)
            .header("X-Hara-File-Link-Instance", &self.identity.instance_id)
            .send()
            .await
            .ok()?;
        let cache_control = response.headers().get_all(CACHE_CONTROL);
        let mut directives = cache_control.iter();
        if response.status() != reqwest::StatusCode::OK
            || directives.next().and_then(|value| value.to_str().ok()) != Some("no-store")
            || directives.next().is_some()
            || response
                .content_length()
                .is_some_and(|length| length > MAX_FRAME as u64)
        {
            return None;
        }
        let mut bytes = Vec::with_capacity(256);
        while let Some(chunk) = response.chunk().await.ok()? {
            if chunk.len() > MAX_FRAME - bytes.len() {
                return None;
            }
            bytes.extend_from_slice(&chunk);
        }
        serde_json::from_slice(&bytes).ok()
    }
}

// Bindings are private to this process and get retired only by their matching child.
static ACTIVE: Mutex<Option<Arc<Binding>>> = Mutex::new(None);

pub(crate) fn remember(binding: Binding) -> Option<Identity> {
    let mut current = ACTIVE.lock().ok()?;
    let identity = binding.identity.clone();
    *current = Some(Arc::new(binding));
    Some(identity)
}

pub(crate) fn forget(identity: &Identity) {
    let retired = ACTIVE.lock().ok().and_then(|mut current| {
        if current
            .as_ref()
            .is_some_and(|binding| &binding.identity == identity)
        {
            current.take()
        } else {
            None
        }
    });
    if let (Some(retired), Ok(mut view)) = (retired, MAIN_VIEW.lock()) {
        if view
            .as_ref()
            .is_some_and(|binding| Arc::ptr_eq(&binding.native, &retired))
        {
            let retired_view = view.take();
            drop(view);
            #[cfg(any(feature = "workspace-preview-md", feature = "workspace-preview-csv"))]
            if let Some(retired_view) = retired_view {
                retired_view.preview.retire();
            }
            #[cfg(not(any(feature = "workspace-preview-md", feature = "workspace-preview-csv")))]
            drop(retired_view);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;

    const INSTANCE: &str = "00000000-0000-4000-8000-000000000001";

    fn identity(port: u16) -> Identity {
        Identity {
            protocol: PROTOCOL.into(),
            instance_id: INSTANCE.into(),
            pid: 42,
            port,
            root_device: "7".into(),
            root_inode: "12".into(),
        }
    }

    fn status_json(port: u16) -> serde_json::Value {
        serde_json::json!({"protocol": PROTOCOL, "instanceId": INSTANCE,
            "pid": 42, "port": port, "rootDevice": "7", "rootInode": "12"})
    }

    fn fake_credential() -> String {
        format!("wfl1.{}", "a".repeat(64))
    }

    fn fixture_binding(port: u16) -> Binding {
        Binding {
            identity: identity(port),
            credential: fake_credential(),
        }
    }

    #[test]
    fn offer_has_closed_fields_and_matches_all_native_inputs() {
        let mut offer = status_json(4321);
        offer["credential"] = fake_credential().into();
        let bytes = serde_json::to_vec(&offer).unwrap();
        assert!(Binding::from_frame(&bytes, identity(4321)).is_some());
        for (name, value) in [
            ("protocol", "other".into()),
            ("instanceId", "different".into()),
            ("pid", 43.into()),
            ("port", 4322.into()),
            ("rootDevice", "8".into()),
            ("rootInode", "13".into()),
            ("credential", "public-bearer".into()),
            ("extra", true.into()),
        ] {
            let mut changed = offer.clone();
            changed[name] = value;
            assert!(
                Binding::from_frame(&serde_json::to_vec(&changed).unwrap(), identity(4321))
                    .is_none()
            );
        }
        let duplicate = format!("{{\"port\":4321,{}", &offer.to_string()[1..]);
        assert!(Binding::from_frame(duplicate.as_bytes(), identity(4321)).is_none());
        assert!(Binding::from_frame(&[b' '; MAX_FRAME], identity(4321)).is_none());
    }

    #[test]
    fn child_fd_three_delivers_first_line_without_waiting_for_eof() {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "printf 'fixture\\n' >&3; exec /bin/sleep 2"]);
        let Some(pipe) = LaunchPipe::attach(&mut command) else {
            // Older macOS safely keeps the feature off.
            return;
        };
        for fd in [&pipe.read, &pipe.write] {
            assert_ne!(
                unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_GETFD) } & libc::FD_CLOEXEC,
                0
            );
        }
        let mut child = command.spawn().unwrap();
        let offer = pipe
            .into_reader(Instant::now() + Duration::from_millis(1500))
            .read_frame();
        let still_running = child.try_wait().unwrap().is_none();
        if still_running {
            child.kill().unwrap();
        }
        child.wait().unwrap();
        assert!(still_running);
        assert_eq!(offer.as_deref(), Some(b"fixture".as_slice()));
    }

    #[test]
    fn failed_dup2_retries_once_without_the_file_links_flag() {
        if LaunchPipe::attach(&mut Command::new("/usr/bin/true")).is_none() {
            // Older macOS safely keeps the feature off.
            return;
        }
        let mut builds = 0;
        let (mut child, offer) = spawn_core(true, || {
            builds += 1;
            let mut command = Command::new("/bin/sh");
            command.args(["-c", r#"test "$#" -eq 0"#, "fixture"]);
            if builds == 1 {
                // Lower the limit only in the first child, before the real dup2 executes.
                unsafe {
                    command.pre_exec(|| {
                        let mut limit = libc::rlimit {
                            rlim_cur: 0,
                            rlim_max: 0,
                        };
                        if libc::getrlimit(libc::RLIMIT_NOFILE, &mut limit) == -1 {
                            libc::_exit(125);
                        }
                        limit.rlim_cur = CHILD_FD as libc::rlim_t;
                        if libc::setrlimit(libc::RLIMIT_NOFILE, &limit) == -1 {
                            libc::_exit(125);
                        }
                        Ok(())
                    });
                }
            }
            command
        })
        .unwrap();
        assert!(child.wait().unwrap().success());
        assert_eq!(builds, 2);
        assert!(offer.is_none());
    }

    #[test]
    fn pipe_declines_timeout_truncation_and_oversize() {
        for (data, keep_writer) in [
            (Vec::new(), true),
            (b"truncated".to_vec(), false),
            (vec![b'a'; MAX_FRAME + 1], true),
        ] {
            let mut command = Command::new("/usr/bin/true");
            let Some(pipe) = LaunchPipe::attach(&mut command) else {
                return;
            };
            let LaunchPipe { read, write, .. } = pipe;
            let mut writer = fs::File::from(write);
            writer.write_all(&data).unwrap();
            let writer = keep_writer.then_some(writer);
            let pending = PendingOffer {
                read,
                deadline: Instant::now() + Duration::from_millis(100),
            };
            assert!(pending.read_frame().is_none());
            drop(writer);
        }
    }

    #[test]
    fn status_rejects_redirects_wrong_identities_credentials_and_excess_body() {
        for mode in [
            "valid",
            "redirect",
            "wrong-root",
            "with-credential",
            "no-cache-header",
            "too-large",
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            let server = thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut request = Vec::new();
                while !request.ends_with(b"\r\n\r\n") && request.len() < 2048 {
                    let mut byte = [0];
                    stream.read_exact(&mut byte).unwrap();
                    request.push(byte[0]);
                }
                let request = String::from_utf8(request).unwrap().to_ascii_lowercase();
                assert!(request
                    .starts_with(&format!("GET {STATUS_PATH} HTTP/1.1").to_ascii_lowercase()));
                assert!(request.contains(&format!("host: 127.0.0.1:{port}\r\n")));
                assert!(request.contains(&format!(
                    "authorization: harafilelink {}\r\n",
                    fake_credential()
                )));
                assert!(request.contains(&format!("x-hara-file-link-instance: {INSTANCE}\r\n")));
                assert!(!request.lines().any(|line| line.starts_with("origin:")));
                if mode == "redirect" {
                    write!(stream, "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:{port}/untrusted\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
                    return;
                }
                let mut body = status_json(port);
                if mode == "wrong-root" {
                    body["rootInode"] = "13".into();
                }
                if mode == "with-credential" {
                    body["credential"] = fake_credential().into();
                }
                let body = if mode == "too-large" {
                    "x".repeat(MAX_FRAME + 1)
                } else {
                    body.to_string()
                };
                let cache = if mode == "no-cache-header" {
                    ""
                } else {
                    "Cache-Control: no-store\r\n"
                };
                let _ = write!(stream, "HTTP/1.1 200 OK\r\n{cache}Content-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            });
            let matches = tauri::async_runtime::block_on(fixture_binding(port).confirms_status());
            server.join().unwrap();
            assert_eq!(matches, mode == "valid", "{mode}");
        }
    }

    #[test]
    fn an_old_child_cannot_clear_the_replacement_binding() {
        let old = remember(fixture_binding(4321)).unwrap();
        let replacement = remember(fixture_binding(4322)).unwrap();
        forget(&old);
        assert!(ACTIVE
            .lock()
            .unwrap()
            .as_ref()
            .is_some_and(|entry| entry.identity == replacement));
        forget(&replacement);
        assert!(ACTIVE.lock().unwrap().is_none());
    }
}

const UNAVAILABLE: &str = "Workspace file link unavailable";
const MAX_NATIVE_BODY: usize = 8 * 1024;
const MAX_LINKS: usize = 96;
const WORK_BUDGET: Duration = Duration::from_secs(2);
const LINK_LIFETIME: Duration = Duration::from_secs(5 * 60);
const DIALOG_SPACING: Duration = Duration::from_secs(2);

impl Binding {
    async fn post<T: serde::de::DeserializeOwned>(
        &self,
        action: &'static str,
        body: serde_json::Value,
    ) -> Option<T> {
        use reqwest::header::{HeaderValue, AUTHORIZATION, CACHE_CONTROL, CONTENT_TYPE};
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .http1_only()
            .timeout(STATUS_TIMEOUT)
            .build()
            .ok()?;
        let payload = serde_json::to_vec(&body).ok()?;
        if payload.len() > MAX_NATIVE_BODY {
            return None;
        }
        let mut credential =
            HeaderValue::from_str(&format!("HaraFileLink {}", self.credential)).ok()?;
        credential.set_sensitive(true);
        let mut response = client
            .post(format!(
                "http://127.0.0.1:{}/workspace-file-links/native-v1/{action}",
                self.identity.port
            ))
            .header(AUTHORIZATION, credential)
            .header("X-Hara-File-Link-Instance", &self.identity.instance_id)
            .header(CONTENT_TYPE, "application/json")
            .body(payload)
            .send()
            .await
            .ok()?;
        let mut cache = response.headers().get_all(CACHE_CONTROL).iter();
        if response.status() != reqwest::StatusCode::OK
            || cache.next().and_then(|value| value.to_str().ok()) != Some("no-store")
            || cache.next().is_some()
            || response
                .content_length()
                .is_some_and(|length| length > MAX_NATIVE_BODY as u64)
        {
            return None;
        }
        let mut data = Vec::new();
        while let Some(chunk) = response.chunk().await.ok()? {
            if data.len() + chunk.len() > MAX_NATIVE_BODY {
                return None;
            }
            data.extend_from_slice(&chunk);
        }
        serde_json::from_slice(&data).ok()
    }
}

#[cfg(any(feature = "workspace-preview-md", feature = "workspace-preview-csv"))]
impl Binding {
    pub(super) async fn preview_post<T: serde::de::DeserializeOwned>(
        &self,
        action: &'static str,
        body: serde_json::Value,
        deadline: Instant,
    ) -> Option<T> {
        use reqwest::header::{HeaderValue, AUTHORIZATION, CACHE_CONTROL, CONTENT_TYPE};
        let remaining = deadline.checked_duration_since(Instant::now())?;
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .http1_only()
            .timeout(remaining)
            .build()
            .ok()?;
        let payload = serde_json::to_vec(&body).ok()?;
        if payload.len() > MAX_NATIVE_BODY {
            return None;
        }
        let mut credential =
            HeaderValue::from_str(&format!("HaraFileLink {}", self.credential)).ok()?;
        credential.set_sensitive(true);
        let mut response = client
            .post(format!(
                "http://127.0.0.1:{}/workspace-file-preview/native-v1/{action}",
                self.identity.port
            ))
            .header(AUTHORIZATION, credential)
            .header("X-Hara-File-Link-Instance", &self.identity.instance_id)
            .header(CONTENT_TYPE, "application/json")
            .body(payload)
            .send()
            .await
            .ok()?;
        let mut cache = response.headers().get_all(CACHE_CONTROL).iter();
        if response.status() != reqwest::StatusCode::OK
            || cache.next().and_then(|v| v.to_str().ok()) != Some("no-store")
            || cache.next().is_some()
            || response
                .content_length()
                .is_some_and(|n| n > MAX_NATIVE_BODY as u64)
        {
            return None;
        }
        let mut data = Vec::new();
        while let Some(chunk) = response.chunk().await.ok()? {
            if data.len() + chunk.len() > MAX_NATIVE_BODY || Instant::now() >= deadline {
                return None;
            }
            data.extend_from_slice(&chunk);
        }
        if Instant::now() >= deadline {
            return None;
        }
        // Typed structs reject duplicate and unknown fields, including nested plans.
        serde_json::from_slice(&data).ok()
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct BindReply {
    binding_id: String,
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Prepared {
    root: String,
    root_label: String,
    components: Vec<String>,
    line: usize,
    volume_id: String,
    root_device: String,
    root_inode: String,
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Registered {
    link_id: String,
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Issued {
    ticket_id: String,
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Opened {
    root: String,
    components: Vec<String>,
    line: usize,
    expected: file::Witness,
}
#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Confirmed {}

#[derive(Clone)]
struct DisplayLink {
    link_id: String,
    root_label: String,
    components: Vec<String>,
    line: usize,
}
struct Link {
    display: DisplayLink,
    root: String,
    observed: file::Witness,
    expires: Instant,
}
pub(super) struct ViewBinding {
    pub(super) native: Arc<Binding>,
    pub(super) id: String,
    links: Mutex<Vec<Link>>,
    #[cfg(any(feature = "workspace-preview-md", feature = "workspace-preview-csv"))]
    pub(super) preview: super::workspace_file_preview::g2::State,
}
pub(super) static MAIN_VIEW: Mutex<Option<Arc<ViewBinding>>> = Mutex::new(None);
static BINDING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static BLOCKING_FILE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static DIALOG: Mutex<(bool, Option<Instant>)> = Mutex::new((false, None));

struct Flag(&'static std::sync::atomic::AtomicBool);
impl Flag {
    fn take(flag: &'static std::sync::atomic::AtomicBool) -> Option<Self> {
        use std::sync::atomic::Ordering::{AcqRel, Acquire};
        flag.compare_exchange(false, true, AcqRel, Acquire)
            .ok()
            .map(|_| Self(flag))
    }
}
impl Drop for Flag {
    fn drop(&mut self) {
        self.0.store(false, std::sync::atomic::Ordering::Release);
    }
}

pub(super) struct ConfirmationSlot;
impl ConfirmationSlot {
    pub(super) fn enter() -> Option<Self> {
        let mut state = DIALOG.lock().ok()?;
        let now = Instant::now();
        if state.0
            || state
                .1
                .is_some_and(|previous| now.duration_since(previous) < DIALOG_SPACING)
        {
            return None;
        }
        *state = (true, Some(now));
        Some(Self)
    }
}
impl Drop for ConfirmationSlot {
    fn drop(&mut self) {
        if let Ok(mut state) = DIALOG.lock() {
            state.0 = false;
        }
    }
}

fn current_native(native: &Arc<Binding>) -> bool {
    super::process_is_alive(native.identity.pid)
        && ACTIVE.lock().is_ok_and(|slot| {
            slot.as_ref()
                .is_some_and(|active| Arc::ptr_eq(active, native))
        })
}
pub(super) fn current_view(view: &Arc<ViewBinding>) -> bool {
    current_native(&view.native)
        && MAIN_VIEW.lock().is_ok_and(|slot| {
            slot.as_ref()
                .is_some_and(|active| Arc::ptr_eq(active, view))
        })
}
pub(super) async fn activate_view() -> Option<String> {
    let _gate = Flag::take(&BINDING)?;
    let native = ACTIVE.lock().ok()?.as_ref()?.clone();
    // During a reconnect the old view must immediately stop being eligible for any new operation.
    let retired_view = MAIN_VIEW.lock().ok()?.take();
    #[cfg(any(feature = "workspace-preview-md", feature = "workspace-preview-csv"))]
    if let Some(retired_view) = retired_view {
        retired_view.preview.retire();
    }
    #[cfg(not(any(feature = "workspace-preview-md", feature = "workspace-preview-csv")))]
    drop(retired_view);
    if !current_native(&native) || !native.confirms_status().await {
        return None;
    }
    let reply: BindReply = native.post("bind", serde_json::json!({})).await?;
    if !valid_instance(&reply.binding_id) || !current_native(&native) {
        return None;
    }
    let id = reply.binding_id;
    #[cfg(any(feature = "workspace-preview-md", feature = "workspace-preview-csv"))]
    let preview = super::workspace_file_preview::g2::State::hello(&native, &id).await;
    if !current_native(&native) {
        return None;
    }
    *MAIN_VIEW.lock().ok()? = Some(Arc::new(ViewBinding {
        native,
        id: id.clone(),
        links: Mutex::new(Vec::new()),
        #[cfg(any(feature = "workspace-preview-md", feature = "workspace-preview-csv"))]
        preview,
    }));
    Some(id)
}

pub(super) async fn disk<T: Send + 'static>(
    op: impl FnOnce(Instant) -> Option<T> + Send + 'static,
) -> Option<T> {
    let guard = Flag::take(&BLOCKING_FILE)?;
    let (send, receive) = std::sync::mpsc::sync_channel(1);
    let deadline = Instant::now() + WORK_BUDGET;
    // A timed-out syscall cannot leave a queue of further blocked filesystem jobs behind it.
    std::thread::Builder::new()
        .name("hara-file-link-fs".into())
        .spawn(move || {
            let _guard = guard;
            let _ = send.send(objc2::rc::autoreleasepool(|_| op(deadline)));
        })
        .ok()?;
    tauri::async_runtime::spawn_blocking(move || {
        receive
            .recv_timeout(deadline.saturating_duration_since(Instant::now()))
            .ok()
            .flatten()
    })
    .await
    .ok()
    .flatten()
}

impl ViewBinding {
    async fn discard(&self, id: &str) {
        let _: Option<Confirmed> = self
            .native
            .post(
                "discard",
                serde_json::json!({ "bindingId": self.id, "id": id }),
            )
            .await;
    }
    async fn register(view: &Arc<Self>, reference: String) -> Option<DisplayLink> {
        if !current_view(view) || !valid_instance(&reference) {
            return None;
        }
        let planned: Prepared = view
            .native
            .post(
                "prepare",
                serde_json::json!({ "bindingId": view.id, "id": reference }),
            )
            .await?;
        let root_label = planned.root_label;
        if root_label.is_empty() || root_label.len() > 320 || root_label.chars().any(|c| c.is_control()
            || matches!(c, '/' | '\\' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}'))
            || !(1..=1_000_000).contains(&planned.line) { view.discard(&reference).await; return None; }
        let root = planned.root;
        let components = planned.components;
        let checked_root = root.clone();
        let checked_components = components.clone();
        let checked =
            disk(move |deadline| file::inspect(&checked_root, &checked_components, deadline)).await;
        let Some(observed) = checked.filter(|value| {
            value.matches_root(
                &planned.volume_id,
                &planned.root_device,
                &planned.root_inode,
            ) && current_view(view)
        }) else {
            view.discard(&reference).await;
            return None;
        };
        let reply: Registered = view
            .native
            .post(
                "register",
                serde_json::json!({
                    "bindingId": view.id, "id": reference, "observed": &observed
                }),
            )
            .await?;
        if !valid_instance(&reply.link_id) || !current_view(view) {
            return None;
        }
        let display = DisplayLink {
            link_id: reply.link_id,
            root_label,
            components,
            line: planned.line,
        };
        let mut links = view.links.lock().ok()?;
        let now = Instant::now();
        links.retain(|link| link.expires > now);
        if links.len() >= MAX_LINKS {
            links.remove(0);
        }
        links.push(Link {
            display: display.clone(),
            root,
            observed,
            expires: now + LINK_LIFETIME,
        });
        Some(display)
    }
    fn take_link(&self, id: &str) -> Option<Link> {
        let mut links = self.links.lock().ok()?;
        let index = links
            .iter()
            .position(|link| link.display.link_id == id && Instant::now() < link.expires)?;
        Some(links.swap_remove(index))
    }
    async fn open_confirmed(view: &Arc<Self>, link: Link) -> Option<file::Preview> {
        if !current_view(view) || Instant::now() >= link.expires {
            return None;
        }
        let ticket: Issued = view
            .native
            .post(
                "issue",
                serde_json::json!({
                    "bindingId": view.id, "id": link.display.link_id
                }),
            )
            .await?;
        if !valid_instance(&ticket.ticket_id) {
            return None;
        }
        let id = ticket.ticket_id;
        let result = async {
            if !current_view(view) {
                return None;
            }
            let opened: Opened = view
                .native
                .post(
                    "open",
                    serde_json::json!({ "bindingId": view.id, "id": id }),
                )
                .await?;
            if opened.line != link.display.line
                || opened.components != link.display.components
                || opened.root != link.root
                || opened.expected != link.observed
                || !current_view(view)
            {
                return None;
            }
            let (observed, preview) = disk(move |deadline| {
                file::read(
                    &opened.root,
                    &opened.components,
                    &opened.expected,
                    opened.line,
                    deadline,
                )
            })
            .await?;
            if !current_view(view) {
                return None;
            }
            let _: Confirmed = view
                .native
                .post(
                    "confirm",
                    serde_json::json!({
                        "bindingId": view.id, "id": id, "observed": observed
                    }),
                )
                .await?;
            current_view(view).then_some(preview)
        }
        .await;
        if result.is_none() {
            view.discard(&id).await;
        }
        result
    }
}

async fn confirm_in_window(
    window: &tauri::WebviewWindow,
    link: &DisplayLink,
    locale: &str,
) -> Option<bool> {
    use objc2_app_kit::{NSAlert, NSAlertSecondButtonReturn};
    use objc2_foundation::NSString;
    let (title, cancel, open) = match locale {
        "zh-Hant" => ("在 Hara 中開啟這個檔案？", "取消", "開啟"),
        "zh-Hans" => ("在 Hara 中打开此文件？", "取消", "打开"),
        _ => ("Open this file in Hara?", "Cancel", "Open"),
    };
    let body = format!(
        "{}\n{}:{}",
        link.root_label,
        link.components.join("/"),
        link.line
    );
    let (send, receive) = std::sync::mpsc::sync_channel(1);
    let current = window.clone();
    window
        .run_on_main_thread(move || {
            let answer = objc2::MainThreadMarker::new().is_some_and(|main| {
                if !current.is_focused().unwrap_or(false) {
                    return false;
                }
                let alert = NSAlert::new(main);
                alert.setMessageText(&NSString::from_str(title));
                alert.setInformativeText(&NSString::from_str(&body));
                let cancel = alert.addButtonWithTitle(&NSString::from_str(cancel));
                cancel.setKeyEquivalent(&NSString::from_str("\r"));
                let open = alert.addButtonWithTitle(&NSString::from_str(open));
                open.setKeyEquivalent(&NSString::from_str(""));
                alert.runModal() == NSAlertSecondButtonReturn
            });
            let _ = send.send(answer);
        })
        .ok()?;
    tauri::async_runtime::spawn_blocking(move || receive.recv().ok())
        .await
        .ok()
        .flatten()
}

#[derive(serde::Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Request {
    Bind,
    Register { id: String },
    Open { id: String, locale: Option<String> },
}
#[derive(serde::Serialize)]
#[serde(untagged)]
pub(crate) enum Reply {
    Binding {
        #[serde(rename = "bindingId")]
        binding_id: String,
        #[cfg(any(feature = "workspace-preview-md", feature = "workspace-preview-csv"))]
        #[serde(rename = "previewFormats", skip_serializing_if = "Vec::is_empty")]
        preview_formats: Vec<String>,
    },
    Link {
        #[serde(rename = "linkId")]
        link_id: String,
    },
    Preview(file::Preview),
}

#[tauri::command]
pub(crate) async fn workspace_file_link(
    window: tauri::WebviewWindow,
    request: Request,
) -> Result<Option<Reply>, String> {
    if window.label() != "main" || !allowed(&window.config().identifier) {
        return Ok(None);
    }
    if let Request::Bind = request {
        return Ok(activate_view().await.map(|binding_id| Reply::Binding {
            #[cfg(any(feature = "workspace-preview-md", feature = "workspace-preview-csv"))]
            preview_formats: MAIN_VIEW
                .lock()
                .ok()
                .and_then(|slot| {
                    slot.as_ref()
                        .filter(|v| v.id == binding_id)
                        .map(|v| v.preview.formats())
                })
                .unwrap_or_default(),
            binding_id,
        }));
    }
    let view = MAIN_VIEW
        .lock()
        .map_err(|_| UNAVAILABLE.to_string())?
        .clone()
        .ok_or(UNAVAILABLE)?;
    if !current_view(&view) {
        return Ok(None);
    }
    Ok(match request {
        Request::Bind => None,
        Request::Register { id } => {
            ViewBinding::register(&view, id)
                .await
                .map(|link| Reply::Link {
                    link_id: link.link_id,
                })
        }
        Request::Open { id, locale } => {
            let _slot = ConfirmationSlot::enter().ok_or(UNAVAILABLE)?;
            let link = view.take_link(&id).ok_or(UNAVAILABLE)?;
            if confirm_in_window(&window, &link.display, locale.as_deref().unwrap_or("en")).await
                != Some(true)
            {
                view.discard(&id).await;
                return Ok(None);
            }
            ViewBinding::open_confirmed(&view, link)
                .await
                .map(Reply::Preview)
        }
    })
}

#[cfg(test)]
#[path = "workspace_file_links_pair_tests.rs"]
mod paired_tests;
