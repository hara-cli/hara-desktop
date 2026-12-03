//! Private bootstrap for file links. Nothing in this module is part of the renderer DTO or IPC.
use std::fs;
use std::io;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::os::unix::{fs::MetadataExt, process::CommandExt};
use std::path::Path;
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const PROTOCOL: &str = "workspace.file-links.native.v1";
const STATUS_PATH: &str = "/workspace-file-links/native-v1/status";
const MAX_FRAME: usize = 1024;
const CHILD_FD: libc::c_int = 3;
const OFFER_TIMEOUT: Duration = Duration::from_secs(20);
const STATUS_TIMEOUT: Duration = Duration::from_secs(2);

// Enable only once the reviewed Core ticket transport and Desk consumer are paired.
pub(crate) const ROLLOUT_ENABLED: bool = false;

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
static ACTIVE: Mutex<Option<Binding>> = Mutex::new(None);

pub(crate) fn remember(binding: Binding) -> Option<Identity> {
    let mut current = ACTIVE.lock().ok()?;
    let identity = binding.identity.clone();
    *current = Some(binding);
    Some(identity)
}

pub(crate) fn forget(identity: &Identity) {
    if let Ok(mut current) = ACTIVE.lock() {
        if current
            .as_ref()
            .is_some_and(|binding| &binding.identity == identity)
        {
            *current = None;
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
