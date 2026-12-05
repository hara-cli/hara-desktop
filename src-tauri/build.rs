fn main() {
    println!("cargo:rerun-if-env-changed=HARA_DESKTOP_UPDATE_CHANNEL");
    let channel = std::env::var("HARA_DESKTOP_UPDATE_CHANNEL").unwrap_or_else(|_| "stable".into());
    assert!(
        matches!(channel.as_str(), "candidate" | "stable"),
        "unsupported Hara update channel"
    );
    println!("cargo:rustc-env=HARA_DESKTOP_UPDATE_CHANNEL={channel}");
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos")
        && (std::env::var_os("CARGO_FEATURE_WORKSPACE_PREVIEW_MD").is_some()
            || std::env::var_os("CARGO_FEATURE_WORKSPACE_PREVIEW_CSV").is_some())
    {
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
            assert!(cmd
                .arg("-o")
                .arg(binary)
                .status()
                .expect("helper compile")
                .success());
            assert!(std::process::Command::new("/usr/bin/codesign")
                .args(["--force", "--sign", "-"])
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
    }
    tauri_build::build()
}
