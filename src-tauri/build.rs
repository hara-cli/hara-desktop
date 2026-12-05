#[path = "formal-preview-gate.rs"]
mod formal_preview_gate;

fn main() {
    println!("cargo:rerun-if-env-changed=HARA_DESKTOP_UPDATE_CHANNEL");
    let channel = std::env::var("HARA_DESKTOP_UPDATE_CHANNEL").unwrap_or_else(|_| "stable".into());
    assert!(
        matches!(channel.as_str(), "candidate" | "stable"),
        "unsupported Hara update channel"
    );
    println!("cargo:rustc-env=HARA_DESKTOP_UPDATE_CHANNEL={channel}");
    let darwin = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos");
    let preview = std::env::var_os("CARGO_FEATURE_WORKSPACE_PREVIEW_MD").is_some()
        || std::env::var_os("CARGO_FEATURE_WORKSPACE_PREVIEW_CSV").is_some();
    let local = std::env::var_os("CARGO_FEATURE_WORKSPACE_PREVIEW_LOCAL_B").is_some();
    let distribution = std::env::var_os("CARGO_FEATURE_WORKSPACE_PREVIEW_DISTRIBUTION_A").is_some();
    println!("cargo:rerun-if-env-changed=HARA_FORMAL_PREVIEW_CLOSED");
    println!("cargo:rerun-if-changed=formal-preview-gate.rs");
    formal_preview_gate::check(
        std::env::var_os("HARA_FORMAL_PREVIEW_CLOSED").as_deref(),
        std::env::var_os("CARGO_FEATURE_WORKSPACE_FILE_LINKS_P2").is_some(),
        local,
        std::env::var_os("CARGO_ENCODED_RUSTFLAGS").as_deref(),
        std::env::var_os("RUSTFLAGS").as_deref(),
    )
    .expect("formal preview gate");

    // Explicit mutually exclusive compile-time preview signing modes; no fallback.
    assert!(
        !(local || distribution) || darwin && preview,
        "preview signing mode requires macOS preview"
    );
    assert!(
        !preview || darwin && (local != distribution),
        "preview requires exactly one Darwin signing mode"
    );
    if preview {
        let out = std::path::PathBuf::from(std::env::var_os("OUT_DIR").expect("OUT_DIR"));
        let arch = std::env::var("CARGO_CFG_TARGET_ARCH").expect("target arch");
        let arch = match arch.as_str() {
            "aarch64" => "arm64",
            "x86_64" => "x86_64",
            _ => panic!("unsupported preview architecture"),
        };
        let source = "native/workspace-preview/name-witness.c";
        println!("cargo:rerun-if-changed={source}");
        let object = out.join("preview-name.o");
        let archive = out.join("libpreview_name.a");
        assert!(std::process::Command::new("/usr/bin/clang")
            .args([
                "-arch",
                arch,
                "-mmacosx-version-min=13.3",
                "-std=c11",
                "-D_DARWIN_C_SOURCE",
                "-Wall",
                "-Wextra",
                "-Werror",
                "-c",
                source,
                "-o"
            ])
            .arg(&object)
            .status()
            .expect("clang")
            .success());
        assert!(std::process::Command::new("/usr/bin/ar")
            .arg("rcs")
            .arg(&archive)
            .arg(&object)
            .status()
            .expect("archive")
            .success());
        // Closed feature builds package the exact signed bytes in the native executable.
        // The local fixture uses ad-hoc identity only; no Developer ID or release signing.
        let dir = std::path::Path::new("native/workspace-preview");
        for name in ["CORE-SHA256SUMS", "preview.rs", "worker.c", "supervisor.c"] {
            println!("cargo:rerun-if-changed={}", dir.join(name).display());
        }
        assert!(std::process::Command::new("/usr/bin/shasum")
            .args(["-a", "256", "-c", "CORE-SHA256SUMS"])
            .current_dir(dir)
            .status()
            .expect("source pins")
            .success());
        // Distribution inputs are constructed once by the same frozen build
        // entrance that passes build-id and hashes to the signing wrapper.
        // Do not create or ad-hoc sign any embedded helpers in this mode.
        if distribution {
            for key in [
                "HARA_PREVIEW_SIGN_BUILD_ID",
                "HARA_PREVIEW_SIGN_ARCH",
                "HARA_PREVIEW_UNSIGNED_SUPERVISOR",
                "HARA_PREVIEW_UNSIGNED_WORKER",
                "HARA_PREVIEW_SIGN_SUPERVISOR_SHA256",
                "HARA_PREVIEW_SIGN_WORKER_SHA256",
            ] {
                println!("cargo:rerun-if-env-changed={key}");
            }
            let id = std::env::var("HARA_PREVIEW_SIGN_BUILD_ID").expect("frozen build-id");
            assert!(
                id.len() == 32
                    && id
                        .bytes()
                        .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
            );
            assert_eq!(std::env::var("HARA_PREVIEW_SIGN_ARCH").as_deref(), Ok(arch));
            for role in ["SUPERVISOR", "WORKER"] {
                let path = std::path::PathBuf::from(
                    std::env::var_os(format!("HARA_PREVIEW_UNSIGNED_{role}"))
                        .expect("unsigned helper"),
                );
                assert!(
                    path.is_absolute()
                        && path.canonicalize().expect("unsigned helper path") == path
                );
                println!("cargo:rerun-if-changed={}", path.display());
                let result = std::process::Command::new("/usr/bin/shasum")
                    .args(["-a", "256"])
                    .arg(&path)
                    .output()
                    .expect("unsigned digest");
                assert!(result.status.success());
                let digest = std::str::from_utf8(&result.stdout)
                    .expect("digest")
                    .split_whitespace()
                    .next()
                    .expect("digest");
                assert_eq!(
                    digest,
                    std::env::var(format!("HARA_PREVIEW_SIGN_{role}_SHA256"))
                        .expect("unsigned pin")
                );
            }
            println!("cargo:rustc-env=HARA_PREVIEW_DISTRIBUTION_BUILD_ID={id}");
            println!("cargo:rustc-link-search=native={}", out.display());
            println!("cargo:rustc-link-lib=static=preview_name");
            tauri_build::build();
            return;
        }
        let verify_source = dir.join("desk-signature.c");
        println!("cargo:rerun-if-changed={}", verify_source.display());
        let verify_object = out.join("preview-identity.o");
        let verify_archive = out.join("libpreview_identity.a");
        let pin_tool = out.join("preview-pin-tool");
        let c_flags = [
            "-mmacosx-version-min=13.3",
            "-std=c11",
            "-D_DARWIN_C_SOURCE",
            "-Wall",
            "-Wextra",
            "-Werror",
        ];
        assert!(std::process::Command::new("/usr/bin/clang")
            .args(c_flags)
            .args(["-arch", arch, "-c"])
            .arg(&verify_source)
            .arg("-o")
            .arg(&verify_object)
            .status()
            .expect("native verifier")
            .success());
        assert!(std::process::Command::new("/usr/bin/ar")
            .arg("rcs")
            .arg(&verify_archive)
            .arg(&verify_object)
            .status()
            .expect("native verifier archive")
            .success());
        // Run the host-arch pin tool even for cross-architecture local builds.
        assert!(std::process::Command::new("/usr/bin/clang")
            .args(c_flags)
            .arg("-DHARA_PREVIEW_BUILD_PIN_TOOL")
            .arg(&verify_source)
            .args([
                "-framework",
                "Security",
                "-framework",
                "CoreFoundation",
                "-lbsm",
                "-o"
            ])
            .arg(&pin_tool)
            .status()
            .expect("build pin tool")
            .success());
        let parser = out.join("preview-parser.a");
        let worker = out.join("preview-worker");
        let supervisor = out.join("preview-supervisor");
        assert!(
            std::process::Command::new(std::env::var_os("RUSTC").expect("Rust compiler"))
                .args([
                    "--edition=2024",
                    "--crate-type=staticlib",
                    "-C",
                    "opt-level=2",
                    "-C",
                    "panic=abort",
                    "-C",
                    "strip=debuginfo",
                    "--target",
                    &std::env::var("TARGET").expect("target")
                ])
                .arg(dir.join("preview.rs"))
                .arg("-o")
                .arg(&parser)
                .status()
                .expect("parser compile")
                .success()
        );
        for (source, binary, library) in [
            ("worker.c", &worker, Some(&parser)),
            ("supervisor.c", &supervisor, None),
        ] {
            let mut cmd = std::process::Command::new("/usr/bin/clang");
            cmd.args([
                "-arch",
                arch,
                "-mmacosx-version-min=13.3",
                "-std=c11",
                "-D_DARWIN_C_SOURCE",
                "-Wall",
                "-Wextra",
                "-Werror",
                "-O2",
            ])
            .arg(dir.join(source));
            if let Some(lib) = library {
                cmd.arg(lib);
            }
            if library.is_none() {
                cmd.args([
                    "-DHARA_PREVIEW_LOCAL_B",
                    "-framework",
                    "Security",
                    "-framework",
                    "CoreFoundation",
                ]);
            }
            if binary.exists() {
                std::fs::remove_file(binary).expect("replace own prior generated helper");
            }
            assert!(cmd
                .arg("-o")
                .arg(binary)
                .status()
                .expect("helper compile")
                .success());
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(binary, std::fs::Permissions::from_mode(0o555))
                    .expect("signed fixture mode");
            }
            assert!(std::process::Command::new("/usr/bin/codesign")
                .args(["--force", "--sign", "-", "--options", "runtime"])
                .arg(binary)
                .status()
                .expect("local fixture signature")
                .success());
            assert!(std::process::Command::new("/usr/bin/codesign")
                .args(["--verify", "--strict"])
                .arg(binary)
                .status()
                .expect("helper verify")
                .success());
            let hash = std::process::Command::new(&pin_tool)
                .arg(binary)
                .output()
                .expect("native CDHash");
            assert!(hash.status.success(), "local helper signature check");
            let cdhash = std::str::from_utf8(&hash.stdout).expect("CDHash").trim();
            assert!(
                cdhash.len() == 40
                    && cdhash
                        .bytes()
                        .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
            );
            println!(
                "cargo:rustc-env=HARA_PREVIEW_{}_CDHASH={cdhash}",
                if library.is_some() {
                    "WORKER"
                } else {
                    "SUPERVISOR"
                }
            );
            let output = std::process::Command::new("/usr/bin/shasum")
                .args(["-a", "256"])
                .arg(binary)
                .output()
                .expect("binary digest");
            assert!(output.status.success());
            let digest = std::str::from_utf8(&output.stdout)
                .expect("digest")
                .split_whitespace()
                .next()
                .expect("digest");
            assert_eq!(digest.len(), 64);
            println!(
                "cargo:rustc-env=HARA_PREVIEW_{}_SHA={digest}",
                if library.is_some() {
                    "WORKER"
                } else {
                    "SUPERVISOR"
                }
            );
        }
        println!("cargo:rustc-link-search=native={}", out.display());
        println!("cargo:rustc-link-lib=static=preview_name");
        println!("cargo:rustc-link-lib=static=preview_identity");
        println!("cargo:rustc-link-lib=framework=Security");
        println!("cargo:rustc-link-lib=framework=CoreFoundation");
        println!("cargo:rustc-link-lib=bsm");
    }
    tauri_build::build()
}
