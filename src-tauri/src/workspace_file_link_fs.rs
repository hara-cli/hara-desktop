//! Descriptor-relative metadata checks and bounded text reads for native Workspace file links.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::ffi::{CStr, CString};
use std::fs::File;
use std::io::Read;
use std::mem::MaybeUninit;
use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};
use std::path::Path;
use std::time::Instant;

const MAX_FILE: u64 = 1024 * 1024;
const MAX_PREVIEW: usize = 64 * 1024;
const MAX_LINES: usize = 201;
const SF_DATALESS: u32 = 0x4000_0000; // Darwin sys/stat.h.
const DIRECTORY: libc::c_int =
    libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC;

#[derive(Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Witness {
    actual_path: String,
    volume_id: String,
    root_device: String,
    root_inode: String,
    leaf_device: String,
    leaf_inode: String,
    directory_chain_sha256: String,
    size: u64,
    modified_ns: String,
    changed_ns: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Preview {
    pub first_line: usize,
    pub text: String,
}
struct Located {
    parent: OwnedFd,
    leaf: CString,
    witness: Witness,
}

pub(super) fn component(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 255
        && !value.starts_with('.')
        && !value.ends_with(['.', ' '])
        && value.chars().all(|c| {
            c.is_alphanumeric()
                || matches!(c, ' ' | '.' | '_' | '-')
                || ('\u{0300}'..='\u{036f}').contains(&c)
        })
}

fn open(raw: libc::c_int) -> Option<OwnedFd> {
    (raw >= 0).then(|| unsafe { OwnedFd::from_raw_fd(raw) })
}
fn stat(fd: &OwnedFd) -> Option<libc::stat> {
    let mut state = MaybeUninit::uninit();
    (unsafe { libc::fstat(fd.as_raw_fd(), state.as_mut_ptr()) } == 0)
        .then(|| unsafe { state.assume_init() })
}
fn stat_at(parent: &OwnedFd, leaf: &CStr) -> Option<libc::stat> {
    let mut state = MaybeUninit::uninit();
    (unsafe {
        libc::fstatat(
            parent.as_raw_fd(),
            leaf.as_ptr(),
            state.as_mut_ptr(),
            libc::AT_SYMLINK_NOFOLLOW,
        )
    } == 0)
        .then(|| unsafe { state.assume_init() })
}
fn path_at(fd: &OwnedFd) -> Option<String> {
    let mut path = [0_u8; libc::PATH_MAX as usize];
    if unsafe { libc::fcntl(fd.as_raw_fd(), libc::F_GETPATH, path.as_mut_ptr()) } != 0 {
        return None;
    }
    Some(
        CStr::from_bytes_until_nul(&path)
            .ok()?
            .to_str()
            .ok()?
            .to_owned(),
    )
}

fn volume(fd: &OwnedFd) -> Option<String> {
    let mut fs = MaybeUninit::<libc::statfs>::uninit();
    if unsafe { libc::fstatfs(fd.as_raw_fd(), fs.as_mut_ptr()) } != 0 {
        return None;
    }
    let fs = unsafe { fs.assume_init() };
    if fs.f_flags & libc::MNT_LOCAL as u32 == 0
        || unsafe { CStr::from_ptr(fs.f_fstypename.as_ptr()) }.to_bytes() != b"apfs"
    {
        return None;
    }
    let mut attrs = libc::attrlist {
        bitmapcount: libc::ATTR_BIT_MAP_COUNT as u16,
        reserved: 0,
        commonattr: 0,
        volattr: libc::ATTR_VOL_INFO | libc::ATTR_VOL_UUID,
        dirattr: 0,
        fileattr: 0,
        forkattr: 0,
    };
    let mut result = [0_u8; 20];
    if unsafe {
        libc::fgetattrlist(
            fd.as_raw_fd(),
            (&mut attrs as *mut libc::attrlist).cast(),
            result.as_mut_ptr().cast(),
            result.len(),
            0,
        )
    } != 0
        || u32::from_ne_bytes(result[..4].try_into().ok()?) != result.len() as u32
    {
        return None;
    }
    let id = result[4..]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    Some(format!(
        "{}-{}-{}-{}-{}",
        &id[..8],
        &id[8..12],
        &id[12..16],
        &id[16..20],
        &id[20..]
    ))
}

fn ordinary(state: &libc::stat, mode: libc::mode_t) -> bool {
    state.st_mode & libc::S_IFMT == mode && state.st_flags & SF_DATALESS == 0
}

fn ordinary_directory(fd: &OwnedFd, path: &str, deadline: Instant) -> Option<libc::stat> {
    let state = stat(fd)?;
    if Instant::now() >= deadline
        || !ordinary(&state, libc::S_IFDIR)
        || path_at(fd)?.as_str() != path
    {
        return None;
    }
    // Launch Services knows packaging by type as well as the common filename suffixes.
    let ns_path = objc2_foundation::NSString::from_str(path);
    if objc2_app_kit::NSWorkspace::sharedWorkspace().isFilePackageAtPath(&ns_path) {
        return None;
    }
    Some(state)
}

fn locate_with_policy(
    root: &str,
    components: &[String],
    deadline: Instant,
    cap: u64,
    exact: impl Fn(&OwnedFd, &str) -> bool,
) -> Option<Located> {
    let (leaf, parents) = components.split_last()?;
    if root.len() > 4096
        || root == "/"
        || !Path::new(root).is_absolute()
        || components.len() > 32
        || root.as_bytes().iter().any(|byte| byte.is_ascii_control())
        || components.iter().any(|value| !component(value))
    {
        return None;
    }
    let mut path = String::new();
    let mut dir = open(unsafe { libc::open(c"/".as_ptr(), DIRECTORY) })?;
    // Check every ancestor without following symlinks, even before reaching the authorized root.
    for segment in root.strip_prefix('/')?.split('/') {
        if Instant::now() >= deadline || segment.is_empty() || matches!(segment, "." | "..") {
            return None;
        }
        let name = CString::new(segment).ok()?;
        dir = open(unsafe { libc::openat(dir.as_raw_fd(), name.as_ptr(), DIRECTORY) })?;
        path.push('/');
        path.push_str(segment);
        ordinary_directory(&dir, &path, deadline)?;
        if !exact(&dir, segment) {
            return None;
        }
    }
    let root_state = stat(&dir)?;
    let volume_id = volume(&dir)?;
    let mut chain = Sha256::new();
    chain.update(format!("{}:{}\n", root_state.st_dev, root_state.st_ino));
    for segment in parents {
        if Instant::now() >= deadline {
            return None;
        }
        let name = CString::new(segment.as_str()).ok()?;
        dir = open(unsafe { libc::openat(dir.as_raw_fd(), name.as_ptr(), DIRECTORY) })?;
        path.push('/');
        path.push_str(segment);
        let state = ordinary_directory(&dir, &path, deadline)?;
        if state.st_dev != root_state.st_dev || !exact(&dir, segment) {
            return None;
        }
        chain.update(format!("{}:{}\n", state.st_dev, state.st_ino));
    }
    path.push('/');
    path.push_str(leaf);
    let leaf = CString::new(leaf.as_str()).ok()?;
    let observed = stat_at(&dir, &leaf)?;
    let size = u64::try_from(observed.st_size).ok()?;
    if Instant::now() >= deadline
        || !ordinary(&observed, libc::S_IFREG)
        || observed.st_nlink != 1
        || observed.st_dev != root_state.st_dev
        || size > cap
    {
        return None;
    }
    let witness = Witness {
        actual_path: path,
        volume_id,
        root_device: root_state.st_dev.to_string(),
        root_inode: root_state.st_ino.to_string(),
        leaf_device: observed.st_dev.to_string(),
        leaf_inode: observed.st_ino.to_string(),
        directory_chain_sha256: format!("{:x}", chain.finalize()),
        size,
        modified_ns: nanos(observed.st_mtime, observed.st_mtime_nsec)?,
        changed_ns: nanos(observed.st_ctime, observed.st_ctime_nsec)?,
    };
    Some(Located {
        parent: dir,
        leaf,
        witness,
    })
}
// Old P2 policy remains unchanged; the preview path below independently adds exact fd names.
fn locate(root: &str, components: &[String], deadline: Instant) -> Option<Located> {
    locate_with_policy(root, components, deadline, MAX_FILE, |_, _| true)
}

#[cfg(any(feature = "workspace-preview-md", feature = "workspace-preview-csv"))]
fn exact_preview_name(fd: &OwnedFd, name: &str) -> bool {
    unsafe extern "C" {
        fn workspace_preview_exact_fd_name(
            fd: libc::c_int,
            expected: *const libc::c_char,
            size: usize,
        ) -> libc::c_int;
    }
    // The approved spelling is UTF-8 bytes; no case folding or normalization.
    unsafe {
        workspace_preview_exact_fd_name(fd.as_raw_fd(), name.as_ptr().cast(), name.len()) == 1
    }
}
#[cfg(all(
    test,
    any(feature = "workspace-preview-md", feature = "workspace-preview-csv")
))]
mod preview_name_tests {
    use super::*;

    #[test]
    fn exact_name_mismatch_on_same_open_fd_is_rejected() {
        // No alternate-path lookup, F_GETPATH, or witness comparison participates in this test.
        // Use a fresh synthetic fd and change only the expected name bytes.
        let root = std::path::PathBuf::from(
            std::env::var_os("HARA_PREVIEW_TEST_ROOT").expect("one-use fixture root"),
        );
        assert!(root
            .file_name()
            .unwrap()
            .to_string_lossy()
            .starts_with("hara-preview-desk-a-"));
        let directory = root.join("ExactDirectory");
        std::fs::create_dir(&directory).unwrap();
        let file = directory.join("ExactName.md");
        std::fs::write(&file, b"synthetic name-only fixture").unwrap();
        let directory_fd = OwnedFd::from(File::open(&directory).unwrap());
        let file_fd = OwnedFd::from(File::open(&file).unwrap());
        assert!(exact_preview_name(&directory_fd, "ExactDirectory"));
        assert!(exact_preview_name(&file_fd, "ExactName.md"));
        assert!(!exact_preview_name(&file_fd, "exactname.md"));
        assert!(!exact_preview_name(&file_fd, "OtherName.md"));
        assert!(!exact_preview_name(&directory_fd, "exactdirectory"));
    }
}

#[cfg(any(feature = "workspace-preview-md", feature = "workspace-preview-csv"))]
pub(super) fn preview_inspect(
    root: &str,
    components: &[String],
    cap: u64,
    deadline: Instant,
) -> Option<Witness> {
    let found = locate_with_policy(root, components, deadline, cap, exact_preview_name)?;
    let fd = leaf_fd(&found, libc::O_EVTONLY)?;
    (exact_preview_name(&fd, components.last()?) && Instant::now() < deadline)
        .then_some(found.witness)
}
#[cfg(any(feature = "workspace-preview-md", feature = "workspace-preview-csv"))]
pub(super) fn preview_read(
    root: &str,
    components: &[String],
    expected: &Witness,
    cap: u64,
    deadline: Instant,
) -> Option<Vec<u8>> {
    let found = locate_with_policy(root, components, deadline, cap, exact_preview_name)?;
    if found.witness != *expected || Instant::now() >= deadline {
        return None;
    }
    let fd = leaf_fd(&found, libc::O_RDONLY)?;
    if !exact_preview_name(&fd, components.last()?) {
        return None;
    }
    let mut file = File::from(fd);
    let mut bytes = Vec::new();
    (&mut file)
        .take(cap.checked_add(1)?)
        .read_to_end(&mut bytes)
        .ok()?;
    let fd = OwnedFd::from(file);
    if Instant::now() >= deadline
        || bytes.len() as u64 != expected.size
        || bytes.len() as u64 > cap
        || !matches_file(&stat(&fd)?, expected)
        || !matches_file(&stat_at(&found.parent, &found.leaf)?, expected)
        || path_at(&fd)? != expected.actual_path
        || volume(&fd)? != expected.volume_id
        || !exact_preview_name(&fd, components.last()?)
        || preview_inspect(root, components, cap, deadline)? != *expected
    {
        return None;
    }
    Some(bytes)
}

fn nanos(seconds: i64, fraction: i64) -> Option<String> {
    if seconds < 0 || !(0..1_000_000_000).contains(&fraction) {
        return None;
    }
    Some((i128::from(seconds) * 1_000_000_000 + i128::from(fraction)).to_string())
}
fn matches_file(state: &libc::stat, expected: &Witness) -> bool {
    ordinary(state, libc::S_IFREG)
        && state.st_nlink == 1
        && state.st_dev.to_string() == expected.leaf_device
        && state.st_ino.to_string() == expected.leaf_inode
        && u64::try_from(state.st_size).ok() == Some(expected.size)
        && nanos(state.st_mtime, state.st_mtime_nsec).as_deref() == Some(&expected.modified_ns)
        && nanos(state.st_ctime, state.st_ctime_nsec).as_deref() == Some(&expected.changed_ns)
}
fn leaf_fd(location: &Located, flags: libc::c_int) -> Option<OwnedFd> {
    let fd = open(unsafe {
        libc::openat(
            location.parent.as_raw_fd(),
            location.leaf.as_ptr(),
            flags | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_NOCTTY | libc::O_CLOEXEC,
        )
    })?;
    if !matches_file(&stat(&fd)?, &location.witness)
        || path_at(&fd)? != location.witness.actual_path
    {
        return None;
    }
    Some(fd)
}

impl Witness {
    #[cfg(any(feature = "workspace-preview-md", feature = "workspace-preview-csv"))]
    pub(super) fn size(&self) -> u64 {
        self.size
    }
    pub(super) fn matches_root(&self, volume: &str, device: &str, inode: &str) -> bool {
        self.volume_id == volume && self.root_device == device && self.root_inode == inode
    }
}

pub(super) fn inspect(root: &str, components: &[String], deadline: Instant) -> Option<Witness> {
    let found = locate(root, components, deadline)?;
    // An event-only fd confirms the leaf's real spelling without reading its data.
    leaf_fd(&found, libc::O_EVTONLY)?;
    (Instant::now() < deadline).then_some(found.witness)
}

pub(super) fn read(
    root: &str,
    components: &[String],
    expected: &Witness,
    line: usize,
    deadline: Instant,
) -> Option<(Witness, Preview)> {
    let found = locate(root, components, deadline)?;
    if found.witness != *expected || Instant::now() >= deadline {
        return None;
    }
    let fd = leaf_fd(&found, libc::O_RDONLY)?;
    let mut bytes = Vec::new();
    let mut file = File::from(fd);
    (&mut file)
        .take(MAX_FILE + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    let fd = OwnedFd::from(file);
    if Instant::now() >= deadline
        || bytes.len() as u64 != expected.size
        || !matches_file(&stat(&fd)?, expected)
        || !matches_file(&stat_at(&found.parent, &found.leaf)?, expected)
        || path_at(&fd)? != expected.actual_path
        || volume(&fd)? != expected.volume_id
    {
        return None;
    }
    let after = locate(root, components, deadline)?.witness;
    if after != *expected || Instant::now() >= deadline {
        return None;
    }
    let text = std::str::from_utf8(&bytes).ok()?;
    if text.contains('\0') {
        return None;
    }
    let first_line = line.checked_sub(100).unwrap_or(1).max(1);
    let mut preview = String::new();
    for (index, row) in text
        .split_inclusive('\n')
        .enumerate()
        .skip(first_line - 1)
        .take(MAX_LINES)
    {
        let remaining = MAX_PREVIEW - preview.len();
        if row.len() > remaining {
            // Keep the requested line visible within the preview budget.
            if index + 1 < line {
                return None;
            }
            let mut end = remaining;
            while !row.is_char_boundary(end) {
                end -= 1;
            }
            preview.push_str(&row[..end]);
            break;
        }
        preview.push_str(row);
    }
    if line == 0 || line > text.split('\n').count() {
        return None;
    }
    Some((
        after,
        Preview {
            first_line,
            text: preview,
        },
    ))
}
