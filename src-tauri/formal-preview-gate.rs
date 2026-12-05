// Build-time only guard. The official workflows and signed-Mac entry explicitly
// mark their Cargo invocation. Inspect effective Cargo-generated feature flags,
// not argv text, so defaults, --all-features and indirect activation are covered.
use std::ffi::OsStr;

// rustc can receive an explicit cfg without Cargo activating a manifest feature.
// Be conservative in formal mode: refuse feature assignments in either input,
// including ASCII whitespace before the equals sign.
fn has_feature_assignment(flags: Option<&OsStr>) -> bool {
    flags.is_some_and(|value| {
        value
            .to_string_lossy()
            .split("feature")
            .skip(1)
            .any(|tail| {
                tail.trim_start_matches(|c: char| c.is_ascii_whitespace())
                    .starts_with('=')
            })
    })
}

pub fn check(
    formal: Option<&OsStr>,
    p2: bool,
    local_b: bool,
    encoded_rustflags: Option<&OsStr>,
    rustflags: Option<&OsStr>,
) -> Result<(), &'static str> {
    match formal {
        None => Ok(()), // a local trial, not a release permission
        Some(value) if value == "1" => {
            if p2 || local_b {
                Err("trial-only P2/local-b features are forbidden in a formal build")
            } else if has_feature_assignment(encoded_rustflags) || has_feature_assignment(rustflags)
            {
                Err("feature assignments in Rust flags are forbidden in a formal build")
            } else {
                Ok(())
            }
        }
        Some(_) => Err("invalid formal preview closed marker"),
    }
}

#[cfg(test)]
mod tests {
    use super::check;
    use std::ffi::OsStr;

    #[test]
    fn formal_rejects_each_trial_feature_and_accepts_closed() {
        let formal = Some(OsStr::new("1"));
        assert!(check(formal, false, false, None, None).is_ok());
        for (p2, local) in [(true, false), (false, true), (true, true)] {
            assert!(check(formal, p2, local, None, None).is_err());
        }
    }

    #[test]
    fn formal_rejects_feature_assignments_in_each_rustflags_input() {
        let formal = Some(OsStr::new("1"));
        for raw in ["feature=example", "feature = example"] {
            let flag = Some(OsStr::new(raw));
            assert_eq!(
                check(formal, false, false, flag, None),
                Err("feature assignments in Rust flags are forbidden in a formal build"),
            );
            assert_eq!(
                check(formal, false, false, None, flag),
                Err("feature assignments in Rust flags are forbidden in a formal build"),
            );
            assert!(check(None, true, true, flag, flag).is_ok());
        }
        let ordinary = Some(OsStr::new("-C debuginfo=1"));
        assert!(check(formal, false, false, ordinary, ordinary).is_ok());
    }

    #[test]
    fn local_admission_is_unchanged_and_unknown_marker_fails_closed() {
        for (p2, local) in [(false, false), (true, false), (true, true)] {
            assert!(check(None, p2, local, None, None).is_ok());
        }
        for value in ["", "0", "true", "2"] {
            assert!(check(Some(OsStr::new(value)), false, false, None, None).is_err());
        }
    }
}
